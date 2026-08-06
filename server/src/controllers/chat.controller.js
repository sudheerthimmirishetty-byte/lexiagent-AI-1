const { supabase, isSupabaseConnected } = require('../config/supabase');
const { orchestratorAgent } = require('../services/agents/orchestrator.agent');
const { logActivity } = require('../utils/activityLogger');

const memoryConversations = new Map();
const memoryMessages = new Map();

const createConversation = async (req, res, next) => {
  try {
    const { title, documentId } = req.body;
    const userId = String(req.user._id || req.user.id);

    let conversation;
    const convData = { user_id: userId, title: title || 'New Legal Consultation', last_message: null, document_id: documentId || null };

    if (isSupabaseConnected()) {
      const { data, error } = await supabase.from('conversations').insert([convData]).select().single();
      if (error) {
        const fakeId = 'conv_' + Date.now();
        conversation = { _id: fakeId, id: fakeId, ...convData, messages: [] };
        memoryConversations.set(fakeId, conversation);
      } else {
        conversation = { ...data, _id: data.id, userId: data.user_id, documentId: data.document_id, messages: [] };
      }
    } else {
      const fakeId = 'conv_' + Date.now();
      conversation = { _id: fakeId, id: fakeId, ...convData, messages: [] };
      memoryConversations.set(fakeId, conversation);
    }

    res.status(201).json({ success: true, conversation });
  } catch (err) { next(err); }
};

const getConversations = async (req, res, next) => {
  try {
    const userId = String(req.user._id || req.user.id);
    let conversations = [];

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('conversations').select('*').eq('user_id', userId).order('updated_at', { ascending: false });
      conversations = (data || []).map((c) => ({ ...c, _id: c.id, userId: c.user_id, documentId: c.document_id, lastMessage: c.last_message }));
    } else {
      conversations = Array.from(memoryConversations.values()).filter((c) => c.user_id === userId || c.userId === userId);
    }

    res.json({ success: true, conversations });
  } catch (err) { next(err); }
};

const getConversationById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);
    let conversation = null, messages = [];

    if (isSupabaseConnected()) {
      const { data: conv } = await supabase.from('conversations').select('*').eq('id', id).eq('user_id', userId).single();
      if (conv) {
        conversation = { ...conv, _id: conv.id, userId: conv.user_id, documentId: conv.document_id };
        const { data: msgs } = await supabase.from('messages').select('*').eq('conversation_id', id).order('created_at', { ascending: true });
        messages = (msgs || []).map((m) => ({ ...m, _id: m.id }));
      }
    } else {
      conversation = memoryConversations.get(id);
      messages = (memoryMessages.get(id) || []);
    }

    if (!conversation) return res.status(404).json({ success: false, message: 'Conversation not found.' });
    res.json({ success: true, conversation: { ...conversation, messages } });
  } catch (err) { next(err); }
};

const sendMessage = async (req, res, next) => {
  try {
    const { id: conversationId } = req.params;
    const { message, documentContext } = req.body;
    const userId = String(req.user._id || req.user.id);

    if (!message) return res.status(400).json({ success: false, message: 'Message is required.' });

    let history = [];
    if (isSupabaseConnected()) {
      const { data: histMsgs } = await supabase.from('messages').select('sender,message,ai_response').eq('conversation_id', conversationId).order('created_at', { ascending: true }).limit(20);
      history = (histMsgs || []).map((m) => ({ role: m.sender === 'user' ? 'user' : 'assistant', content: m.message || (m.ai_response?.content || '') }));
    } else {
      const msgs = memoryMessages.get(conversationId) || [];
      history = msgs.slice(-20).map((m) => ({ role: m.sender === 'user' ? 'user' : 'assistant', content: m.message || (m.aiResponse?.content || '') }));
    }

    const agentResponse = await orchestratorAgent({ message, conversationHistory: history, documentContext: documentContext || null });
    const aiResp = agentResponse.data || {};

    const userMsgData = { conversation_id: conversationId, user_id: userId, sender: 'user', message, ai_response: null, tokens_used: 0 };
    const agentMsgData = { conversation_id: conversationId, user_id: userId, sender: 'agent', message: aiResp.content || aiResp.response || 'I processed your request.', ai_response: aiResp, tokens_used: aiResp.tokensUsed || 0 };

    if (isSupabaseConnected()) {
      await supabase.from('messages').insert([userMsgData]);
      await supabase.from('messages').insert([agentMsgData]);
      await supabase.from('conversations').update({ last_message: message, updated_at: new Date() }).eq('id', conversationId);
    } else {
      const msgs = memoryMessages.get(conversationId) || [];
      msgs.push({ ...userMsgData, _id: 'm_' + Date.now(), createdAt: new Date() });
      msgs.push({ ...agentMsgData, _id: 'm_' + (Date.now() + 1), createdAt: new Date() });
      memoryMessages.set(conversationId, msgs);
    }

    await logActivity(userId, `Chat message sent`, 'chat');
    res.json({ success: true, userMessage: userMsgData, agentMessage: { ...agentMsgData, content: agentMsgData.message, response: agentMsgData.message, type: aiResp.type || 'general', risks: aiResp.risks || [], recommendations: aiResp.recommendations || [], draftContent: aiResp.draftContent || null, analysisData: aiResp.analysisData || null, citations: aiResp.citations || [], confidence: aiResp.confidence || 0.95 } });
  } catch (err) { next(err); }
};

const deleteConversation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);

    if (isSupabaseConnected()) {
      await supabase.from('conversations').delete().eq('id', id).eq('user_id', userId);
      await supabase.from('messages').delete().eq('conversation_id', id);
    } else {
      memoryConversations.delete(id);
      memoryMessages.delete(id);
    }

    res.json({ success: true, message: 'Conversation deleted.' });
  } catch (err) { next(err); }
};

module.exports = { createConversation, getConversations, getConversationById, sendMessage, deleteConversation };
