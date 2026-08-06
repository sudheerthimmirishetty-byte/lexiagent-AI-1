const { supabase, isSupabaseConnected } = require('../config/supabase');
const { draftGeneratorAgent } = require('../services/agents/draftGenerator.agent');
const { logActivity } = require('../utils/activityLogger');

const memoryDrafts = new Map();

const generateDraft = async (req, res, next) => {
  try {
    const { draftType, prompt, contextDocumentId, additionalContext } = req.body;
    const userId = String(req.user._id || req.user.id);

    if (!draftType || !prompt)
      return res.status(400).json({ success: false, message: 'Draft type and prompt are required.' });

    let contextDocument = null;
    if (contextDocumentId && isSupabaseConnected()) {
      const { data } = await supabase.from('documents').select('extracted_text,document_name,document_type').eq('id', contextDocumentId).single();
      if (data) contextDocument = { extractedText: data.extracted_text, documentName: data.document_name, documentType: data.document_type };
    }

    const result = await draftGeneratorAgent({ draftType, prompt, contextDocument, additionalContext });
    const draftData = result.data || {};
    const generatedDraft = draftData.draft || draftData.content || 'Draft generation completed.';
    const title = draftData.title || `${draftType} - ${new Date().toLocaleDateString()}`;

    let draft;
    if (isSupabaseConnected()) {
      const { data, error } = await supabase.from('legal_drafts').insert([{
        user_id: userId, draft_type: draftType, title, prompt, generated_draft: generatedDraft, status: 'draft',
      }]).select().single();

      if (error) {
        const fakeId = 'dft_' + Date.now();
        draft = { _id: fakeId, id: fakeId, userId, draftType, title, prompt, generatedDraft, status: 'draft', createdAt: new Date() };
        memoryDrafts.set(fakeId, draft);
      } else {
        draft = { ...data, _id: data.id, draftType: data.draft_type, generatedDraft: data.generated_draft };
      }
    } else {
      const fakeId = 'dft_' + Date.now();
      draft = { _id: fakeId, id: fakeId, userId, draftType, title, prompt, generatedDraft, status: 'draft', createdAt: new Date() };
      memoryDrafts.set(fakeId, draft);
    }

    await logActivity(userId, `Generated ${draftType} draft: ${title}`, 'draft');
    res.status(201).json({ success: true, message: 'Draft generated successfully.', draft });
  } catch (err) { next(err); }
};

const getDrafts = async (req, res, next) => {
  try {
    const userId = String(req.user._id || req.user.id);
    let drafts = [];

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('legal_drafts').select('*').eq('user_id', userId).order('created_at', { ascending: false });
      drafts = (data || []).map((d) => ({ ...d, _id: d.id, draftType: d.draft_type, generatedDraft: d.generated_draft }));
    } else {
      drafts = Array.from(memoryDrafts.values()).filter((d) => String(d.userId || d.user_id) === userId);
    }

    res.json({ success: true, drafts });
  } catch (err) { next(err); }
};

const getDraftById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);
    let draft = null;

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('legal_drafts').select('*').eq('id', id).eq('user_id', userId).single();
      if (data) draft = { ...data, _id: data.id, draftType: data.draft_type, generatedDraft: data.generated_draft };
    } else {
      draft = memoryDrafts.get(id);
    }

    if (!draft) return res.status(404).json({ success: false, message: 'Draft not found.' });
    res.json({ success: true, draft });
  } catch (err) { next(err); }
};

const updateDraft = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);
    const { generatedDraft, title, status } = req.body;

    let draft;
    if (isSupabaseConnected()) {
      const { data } = await supabase.from('legal_drafts').update({ generated_draft: generatedDraft, title, status, updated_at: new Date() }).eq('id', id).eq('user_id', userId).select().single();
      if (data) draft = { ...data, _id: data.id, draftType: data.draft_type, generatedDraft: data.generated_draft };
    } else {
      draft = memoryDrafts.get(id);
      if (draft) { draft.generatedDraft = generatedDraft || draft.generatedDraft; draft.title = title || draft.title; draft.status = status || draft.status; }
    }

    if (!draft) return res.status(404).json({ success: false, message: 'Draft not found.' });
    res.json({ success: true, message: 'Draft updated.', draft });
  } catch (err) { next(err); }
};

const deleteDraft = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);

    if (isSupabaseConnected()) {
      await supabase.from('legal_drafts').delete().eq('id', id).eq('user_id', userId);
    } else {
      memoryDrafts.delete(id);
    }

    res.json({ success: true, message: 'Draft deleted.' });
  } catch (err) { next(err); }
};

module.exports = { generateDraft, getDrafts, getDraftById, updateDraft, deleteDraft };
