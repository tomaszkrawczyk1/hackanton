import React, { useEffect } from 'react';
import { api } from '../api';
import { formatRelativeTime } from '../format';
import type { Notif } from '../types';
import { Sheet } from './Sheet';

interface NotifsSheetProps {
  open: boolean;
  notifs: Notif[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export const NotifsSheet: React.FC<NotifsSheetProps> = ({ open, notifs, onClose, onRefresh }) => {
  const hasUnread = notifs.some((n) => n.read === 0);

  useEffect(() => {
    if (!open || !hasUnread) return;
    api
      .readNotifs()
      .then(() => onRefresh())
      .catch(() => {});
  }, [open, hasUnread, onRefresh]);

  return (
    <Sheet open={open} onClose={onClose} title="Powiadomienia" subtitle="Terminy ważności, obiady i Strażnik">
      {notifs.length === 0 ? (
        <div className="empty-inline">Brak powiadomień.</div>
      ) : (
        <div className="notif-list">
          {notifs.map((n) => (
            <div key={n.id} className={`notif-item${n.read === 0 ? ' notif-item--unread' : ''}`}>
              <div className="notif-head">
                <strong className="notif-title">{n.title}</strong>
                <span className="notif-time">{formatRelativeTime(n.created)}</span>
              </div>
              {n.body && <p className="notif-body">{n.body}</p>}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
};
