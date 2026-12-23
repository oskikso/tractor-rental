import React from 'react';
import {UserRound} from 'lucide-react';

export default function Avatar({name}) {
  const initials=name?.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
  return <span className="user-avatar" aria-hidden="true">{initials || <UserRound size="56%" strokeWidth={2.1}/>}</span>;
}
