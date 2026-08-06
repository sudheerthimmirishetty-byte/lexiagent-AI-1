const { supabase, isSupabaseConnected } = require('../config/supabase');

const memoryNotifications = new Map();

const getNotifications = async (req, res, next) => {
  try {
    const userId = String(req.user._id || req.user.id);
    let notifications = [];

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
      notifications = (data || []).map((n) => ({ ...n, _id: n.id, isRead: n.is_read }));
    } else {
      notifications = Array.from(memoryNotifications.values()).filter((n) => n.user_id === userId).slice(0, 20);
    }

    const unreadCount = notifications.filter((n) => !n.is_read && !n.isRead).length;
    res.json({ success: true, notifications, unreadCount });
  } catch (err) { next(err); }
};

const markAsRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);

    if (isSupabaseConnected()) {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id).eq('user_id', userId);
    } else {
      const notif = memoryNotifications.get(id);
      if (notif) notif.is_read = true;
    }

    res.json({ success: true, message: 'Notification marked as read.' });
  } catch (err) { next(err); }
};

const markAllAsRead = async (req, res, next) => {
  try {
    const userId = String(req.user._id || req.user.id);

    if (isSupabaseConnected()) {
      await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId).eq('is_read', false);
    } else {
      memoryNotifications.forEach((n) => { if (n.user_id === userId) n.is_read = true; });
    }

    res.json({ success: true, message: 'All notifications marked as read.' });
  } catch (err) { next(err); }
};

const createNotification = async (userId, title, message) => {
  try {
    if (!userId || !title) return;
    if (isSupabaseConnected()) {
      await supabase.from('notifications').insert([{ user_id: String(userId), title, message: message || title, is_read: false }]);
    } else {
      const id = 'notif_' + Date.now();
      memoryNotifications.set(id, { id, user_id: String(userId), title, message: message || title, is_read: false, created_at: new Date() });
    }
  } catch (e) {
    console.warn('[Notification] Could not create notification:', e.message);
  }
};

module.exports = { getNotifications, markAsRead, markAllAsRead, createNotification };
