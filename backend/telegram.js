import {setTimeout as delay} from 'node:timers/promises';
import {changeStatus,deleteRequest} from './calendar.js';

const labels = {new:'Новая',processing:'В обработке',confirmed:'Подтверждена',cancelled:'Отменена',spam:'Спам',completed:'Выполнена',in_progress:'В работе'};
const actions = {new:['processing','confirmed','cancelled','spam'],processing:['confirmed','cancelled','spam'],confirmed:['in_progress','cancelled'],in_progress:['completed']};
const names = {processing:'В обработку',confirmed:'Подтвердить',cancelled:'Отменить',spam:'Спам',in_progress:'Начать работу',completed:'Завершить'};

export function createBot({token,chat,pool,transaction,decryptPhone,transport=fetch}) {
  if (!token || !/^[1-9]\d+$/.test(chat)) throw new Error('Configure TELEGRAM_BOT_TOKEN and private TELEGRAM_CHAT_ID');
  async function call(method,body) {
    const response = await transport('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
      signal:AbortSignal.timeout(method==='getUpdates'?35000:10000)
    });
    const data = await response.json();
    if (method==='deleteMessage' && data.error_code===400) {
      if (/message to delete not found/i.test(data.description)) return true;
      if (/message can.t be deleted/i.test(data.description)) return false;
    }
    if (method==='editMessageText' && data.error_code===400) {
      if (/message is not modified/i.test(data.description)) return true;
      if (/message to edit not found|message can.t be edited/i.test(data.description)) return null;
    }
    if (!response.ok || !data.ok) throw new Error('Telegram '+method+' failed');
    return data.result;
  }
  const send = (text,keyboard=[])=>call('sendMessage',{chat_id:chat,text,reply_markup:{inline_keyboard:keyboard}});
  const button = (text,callback_data)=>({text,callback_data});
  // Serialize delivery for one order, including the first send and a concurrent admin edit.
  const deliveries = new Map();
  const scope = [token.split(':')[0],chat];
  function enqueue(id,work) {
    const key = String(id);
    const task = (deliveries.get(key) || Promise.resolve()).catch(()=>{}).then(work);
    deliveries.set(key,task);
    return task.finally(()=>{ if (deliveries.get(key)===task) deliveries.delete(key); });
  }

  function order(id,messageId) {
    return enqueue(id,()=>deliver(id,messageId));
  }

  function sync(id,clickedId) {
    return enqueue(id,async ()=>{
      const {rows}=await pool.query(`SELECT message_id, displayed_status<>r.status AS stale
        FROM telegram_cards c JOIN service_requests r ON r.id=c.request_id
        WHERE bot_id=$1 AND chat_id=$2 AND request_id=$3 ORDER BY message_id DESC`,[...scope,id]);
      const targets = new Set(rows.filter(r=>r.stale).map(r=>Number(r.message_id)));
      // A button on a card posted before tracking was enabled gives us its ID.
      if (clickedId) targets.add(clickedId);
      const remaining = new Set(rows.map(r=>Number(r.message_id)));
      for (const messageId of targets) {
        const result = await deliver(id,messageId);
        if (result === null) {
          remaining.delete(messageId);
          await pool.query('DELETE FROM telegram_cards WHERE bot_id=$1 AND chat_id=$2 AND message_id=$3',
            [...scope,messageId]);
        } else remaining.add(messageId);
      }
      if (!remaining.size) await deliver(id);
    });
  }

  let cleaning;
  function cleanup() {
    if (cleaning) return cleaning;
    cleaning = drain().finally(()=>{cleaning=null;});
    return cleaning;
  }

  async function drain() {
    const {rows}=await pool.query('SELECT message_id FROM telegram_cleanup WHERE bot_id=$1 AND chat_id=$2',scope);
    for (const {message_id} of rows) {
      const target={chat_id:chat,message_id:Number(message_id)};
      try {
        const deleted=await call('deleteMessage',target);
        if (!deleted) {
          const edited=await call('editMessageText',{...target,text:'Заявка удалена.',reply_markup:{inline_keyboard:[]}});
          if (edited===null) await call('editMessageReplyMarkup',{...target,reply_markup:{inline_keyboard:[]}});
        }
        await pool.query('DELETE FROM telegram_cleanup WHERE bot_id=$1 AND chat_id=$2 AND message_id=$3',[...scope,message_id]);
      } catch { console.warn('Telegram cleanup deferred'); }
    }
  }

  async function queueMessage(db,messageId) {
    await db.query('INSERT INTO telegram_cleanup(bot_id,chat_id,message_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [...scope,messageId]);
  }

  async function deleteClick(cb,id,status,action) {
    const messageId=cb.message.message_id;
    const answer=text=>call('answerCallbackQuery',{callback_query_id:cb.id,text});
    if (action==='keep') {
      await answer('Заявка сохранена');
      return order(id,messageId);
    }
    if (action==='remove') {
      const {rows:[row]}=await pool.query('SELECT status FROM service_requests WHERE id=$1',[id]);
      if (!row) return answer('Заявка уже удалена');
      if (row.status!==status) {
        await answer('Статус изменился');
        return order(id,messageId);
      }
      await answer('Подтвердите удаление');
      return call('editMessageReplyMarkup',{chat_id:chat,message_id:messageId,reply_markup:{inline_keyboard:[
        [button('Удалить №'+id+' навсегда и освободить часы',id+':'+status+':erase')],
        [button('Оставить заявку',id+':'+status+':keep')]
      ]}});
    }
    if (!cb.message.reply_markup?.inline_keyboard?.flat().some(b=>b.callback_data===cb.data))
      return answer('Повторите подтверждение');
    try {
      await transaction(async db=>{
        await deleteRequest(db,id,status);
        await queueMessage(db,messageId);
      });
    } catch (error) {
      if (error.publicStatus===409) {
        await answer('Статус изменился. Удаление отменено');
        return order(id,messageId);
      }
      if (error.publicStatus===404) return answer('Заявка уже удалена');
      throw error;
    }
    await Promise.all([answer('Заявка №'+id+' удалена'),cleanup()]);
  }


  async function retryStale() {
    await cleanup();
    const {rows}=await pool.query(`SELECT DISTINCT request_id FROM telegram_cards c
      JOIN service_requests r ON r.id=c.request_id
      WHERE bot_id=$1 AND chat_id=$2 AND displayed_status<>r.status`,scope);
    for (const row of rows) await sync(row.request_id).catch(()=>console.warn('Telegram edit deferred'));
  }

  async function deliver(id,messageId) {
    const {rows:[r]}=await pool.query(`SELECT r.id,r.service,r.status,r.desired_date::text AS day,
      left(r.desired_time::text,5) AS time,r.duration,r.released_hours,
      to_char(r.finished_at AT TIME ZONE 'Asia/Yekaterinburg','DD.MM.YYYY HH24:MI') AS finished,COALESCE(r.phone_ciphertext,u.phone_ciphertext) AS encrypted
      FROM service_requests r LEFT JOIN users u ON u.id=r.user_id WHERE r.id=$1`,[id]);
    if (!r) return;
    const phone = r.encrypted ? decryptPhone(r.encrypted) : null;
    const text = ['Заявка №'+r.id+' · '+labels[r.status],r.service,
      r.duration ? r.day.split('-').reverse().join('.')+' · '+r.time+' · '+r.duration+' ч (Нягань)' : 'Без брони',
      ...(r.finished ? ['Завершено '+r.finished+' · Освобождено '+r.released_hours+' ч'] : []),
      phone ? '📞 '+phone : 'Телефон не указан'].join('\n');
    const buttons = (actions[r.status]||[]).map(next=>button(names[next],[id,r.status,next].join(':')));
    const keyboard = [];
    while(buttons.length) keyboard.push(buttons.splice(0,2));
    keyboard.push([button('🗑 Удалить заявку',id+':'+r.status+':remove')]);
    const entities = phone ? [{type:'phone_number',offset:text.lastIndexOf(phone),length:phone.length}] : [];
    const result = await call(messageId ? 'editMessageText' : 'sendMessage',{
      chat_id:chat,message_id:messageId,text,entities,reply_markup:{inline_keyboard:keyboard}
    });
    if (result===null) return null;
    const sentId=messageId || result.message_id;
    if (sentId) try {
      await pool.query(`INSERT INTO telegram_cards(bot_id,chat_id,message_id,request_id,displayed_status)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(bot_id,chat_id,message_id)
      DO UPDATE SET displayed_status=EXCLUDED.displayed_status`,[...scope,sentId,id,r.status]);
    } catch(error) {
      // The order may have been deleted while Telegram was sending the card.
      if (error.code!=='23503') throw error;
      await queueMessage(pool,sentId);
      await cleanup();
    }
    return result;
  }

  async function handle(update) {
    const cb=update.callback_query;
    const message=cb ? cb.message : update.message;
    if (message?.chat?.type!=='private' || String(message.chat.id)!==chat ||
        String((cb || message).from?.id)!==chat) return;
    const command=cb ? cb.data : message.text;
    if (!cb && command==='/start') {
      await send('🚜 Диспетчерская подключена. Тест связи прошёл успешно.\n\nНовые заявки появятся здесь. Команда /orders показывает последние активные заявки.',[[button('Активные заявки','orders')]]);
      console.log('Telegram start delivered');
      return;
    }
    if (command==='/orders' || (cb && command==='orders')) {
      if (cb) await call('answerCallbackQuery',{callback_query_id:cb.id});
      const {rows}=await pool.query(`SELECT id,service FROM service_requests WHERE status IN
        ('new','processing','confirmed','in_progress') ORDER BY id DESC LIMIT 10`);
      return send(rows.length?'Последние активные заявки':'Активных заявок нет.',rows.map(r=>[button('№'+r.id+' · '+r.service,'view:'+r.id)]));
    }
    if (!cb) return;
    const [id,from,to]=String(command).split(':');
    if (id==='view' && /^\d+$/.test(from)) {
      const exists=await pool.query('SELECT 1 FROM service_requests WHERE id=$1',[from]);
      if (!exists.rows.length) return call('answerCallbackQuery',{callback_query_id:cb.id,text:'Заявка уже удалена'});
      await call('answerCallbackQuery',{callback_query_id:cb.id});
      return order(from);
    }
    if (/^\d{1,18}$/.test(id) && ['remove','keep','erase'].includes(to))
      return deleteClick(cb,id,from,to);
    if (!/^\d+$/.test(id) || !Object.hasOwn(actions,from) || !actions[from].includes(to)) return;
    const changed=await transaction(async db=>{
      const {rows:[r]}=await db.query('SELECT status FROM service_requests WHERE id=$1 FOR UPDATE',[id]);
      if (r?.status!==from) return false;
      await changeStatus(db,id,to);
      return true;
    });
    await Promise.all([
      call('answerCallbackQuery',{callback_query_id:cb.id,text:changed?labels[to]:'Статус уже изменился'}),
      sync(id,message.message_id)
    ]);
  }

  async function poll() {
    const reconcile = async ()=>{
      try { await retryStale(); }
      catch { console.warn('Telegram reconciliation failed'); }
      setTimeout(reconcile,30000).unref();
    };
    void reconcile();
    let offset=0;
    for (;;) {
      try {
        const updates=await call('getUpdates',{offset,timeout:25,allowed_updates:['message','callback_query']});
        for (const update of updates) {
          await handle(update).catch(()=>console.warn('Telegram update failed'));
          offset=update.update_id+1;
        }
      } catch {
        console.warn('Telegram polling unavailable');
        await delay(5000);
      }
    }
  }
  return {poll,handle,order,send,sync,retryStale,cleanup};
}
