const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { supabase, isSupabaseConnected } = require('../config/supabase');

const memoryUsers = new Map();

const generateToken = (id, email, role) =>
  jwt.sign({ id, email, role }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });

const register = async (req, res, next) => {
  try {
    const { name, email, password, phone } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ success: false, message: 'Name, email and password are required.' });

    const hashedPassword = await bcrypt.hash(password, 12);

    let user;
    if (isSupabaseConnected()) {
      const { data: existing } = await supabase.from('users').select('id').eq('email', email).single();
      if (existing) return res.status(400).json({ success: false, message: 'Email already registered.' });

      const { data, error } = await supabase.from('users').insert([{
        name, email, password: hashedPassword, phone: phone || null, role: 'user',
      }]).select().single();

      if (error) throw new Error(error.message);
      user = data;
    } else {
      const existing = Array.from(memoryUsers.values()).find((u) => u.email === email);
      if (existing) return res.status(400).json({ success: false, message: 'Email already registered.' });

      const id = 'usr_' + Date.now();
      user = { id, name, email, password: hashedPassword, phone, role: 'user', created_at: new Date() };
      memoryUsers.set(id, user);
    }

    const token = generateToken(user.id, user.email, user.role);
    const { password: _, ...safeUser } = user;

    res.status(201).json({ success: true, token, user: safeUser });
  } catch (err) { next(err); }
};

const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ success: false, message: 'Email and password are required.' });

    let user;
    if (isSupabaseConnected()) {
      const { data, error } = await supabase.from('users').select('*').eq('email', email).single();
      if (error || !data) return res.status(401).json({ success: false, message: 'Invalid email or password.' });
      user = data;
    } else {
      user = Array.from(memoryUsers.values()).find((u) => u.email === email);
      if (!user) return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ success: false, message: 'Invalid email or password.' });

    const token = generateToken(user.id, user.email, user.role);
    const { password: _, ...safeUser } = user;

    res.json({ success: true, token, user: safeUser });
  } catch (err) { next(err); }
};

const getMe = async (req, res, next) => {
  try {
    const userId = req.user._id || req.user.id;
    let user = null;

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('users').select('id,name,email,phone,role,bio,profile_image,created_at').eq('id', userId).single();
      user = data;
    } else {
      const u = memoryUsers.get(userId);
      if (u) { const { password: _, ...safe } = u; user = safe; }
    }

    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    res.json({ success: true, user });
  } catch (err) { next(err); }
};

const updateProfile = async (req, res, next) => {
  try {
    const userId = req.user._id || req.user.id;
    const { name, phone, bio } = req.body;

    if (isSupabaseConnected()) {
      const { data, error } = await supabase.from('users').update({ name, phone, bio, updated_at: new Date() }).eq('id', userId).select('id,name,email,phone,bio,role,created_at').single();
      if (error) throw new Error(error.message);
      return res.json({ success: true, user: data });
    }

    const user = memoryUsers.get(userId);
    if (user) { user.name = name || user.name; user.phone = phone || user.phone; user.bio = bio || user.bio; }
    res.json({ success: true, user: user || {} });
  } catch (err) { next(err); }
};

const changePassword = async (req, res, next) => {
  try {
    const userId = req.user._id || req.user.id;
    const { currentPassword, newPassword } = req.body;

    let user;
    if (isSupabaseConnected()) {
      const { data } = await supabase.from('users').select('*').eq('id', userId).single();
      user = data;
    } else {
      user = memoryUsers.get(userId);
    }

    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) return res.status(400).json({ success: false, message: 'Current password is incorrect.' });

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    if (isSupabaseConnected()) {
      await supabase.from('users').update({ password: hashedPassword, updated_at: new Date() }).eq('id', userId);
    } else {
      user.password = hashedPassword;
    }

    res.json({ success: true, message: 'Password changed successfully.' });
  } catch (err) { next(err); }
};

module.exports = { register, login, getMe, updateProfile, changePassword };
