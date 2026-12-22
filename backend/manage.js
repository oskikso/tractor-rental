import { changeStatus } from './calendar.js';
export async function manage(db, decryptPhone, [action, id, status], transaction) {
  if (action === 'list') {
    const result = await db.query('SELECT id,service,desired_date,desired_time,status FROM service_requests ORDER BY id DESC LIMIT 50');
    console.table(result.rows);
    return;
  }
  if (!/^\d+$/.test(id)) throw new Error('Укажите номер заявки');
  const {rows:[row]} = await db.query(`SELECT r.id,r.status,r.service,r.desired_date,r.desired_time,r.address,r.comment,
    r.phone_lookup,COALESCE(r.phone_ciphertext,u.phone_ciphertext) AS encrypted
    FROM service_requests r LEFT JOIN users u ON u.id=r.user_id WHERE r.id=$1`,[id]);
  if (!row) throw new Error('Заявка не найдена');
  switch (action) {
    case 'show': {
      const {encrypted,phone_lookup,...details} = row;
      console.log({...details,phone:decryptPhone(encrypted)});
      break;
    }
    case 'status':
      await transaction(client=>changeStatus(client,id,status));
      break;
    case 'block':
      await db.query('INSERT INTO blocked_phones(phone_lookup) VALUES($1) ON CONFLICT DO NOTHING',[row.phone_lookup]);
      break;
    case 'unblock':
      await db.query('DELETE FROM blocked_phones WHERE phone_lookup=$1',[row.phone_lookup]);
      break;
    default: throw new Error('Используйте list, show, status, block или unblock');
  }
}
