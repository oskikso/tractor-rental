import React, {useEffect, useId, useRef, useState} from 'react';
import {AlertTriangle, CheckCircle2, X} from 'lucide-react';
import './action-dialog.css';

function ActionDialog({title, description, action, danger, onAccept, dismiss}) {
  const ref = useRef(null);
  const id = useId();
  const Icon = danger ? AlertTriangle : CheckCircle2;
  useEffect(()=>{
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('[data-initial]').focus();
    return ()=>dialog.close();
  },[]);
  function close(accepted=false) {
    ref.current.close();
    dismiss();
    if (accepted) onAccept?.();
  }
  return <dialog ref={ref} className="action-dialog" aria-labelledby={id} aria-describedby={id+'-detail'}
    onCancel={event=>{event.preventDefault();close();}}
    onClick={event=>{if(event.target===ref.current)close();}}>
    <div className={danger?'action-body danger':'action-body'}>
      <div className="action-icon"><Icon size={25}/></div>
      <button type="button" className="action-close" aria-label="Закрыть" onClick={()=>close()}><X size={20}/></button>
      <h2 id={id}>{title}</h2>
      <p id={id+'-detail'}>{description}</p>
      <div className="action-buttons">
        {onAccept && <button type="button" data-initial onClick={()=>close()}>Отмена</button>}
        <button type="button" data-initial={onAccept?undefined:true} className="action-accept" onClick={()=>close(true)}>{action}</button>
      </div>
    </div>
  </dialog>;
}

export function useActionDialog() {
  const [options,open] = useState(null);
  return [open, options && <ActionDialog {...options} dismiss={()=>open(null)}/>];
}
