const { supabase, isSupabaseConnected } = require('../config/supabase');
const { extractTextFromFile } = require('../utils/textExtractor');
const { docAnalysisAgent } = require('../services/agents/docAnalysis.agent');
const { riskDetectionAgent } = require('../services/agents/riskDetection.agent');
const { logActivity } = require('../utils/activityLogger');
const fs = require('fs');

const memoryDocuments = new Map();
const memoryAnalyses = new Map();

const uploadDocument = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No document file uploaded.' });

    const { originalname, mimetype, size, path: filePath } = req.file;
    const documentName = req.body.documentName || originalname;
    const userId = req.user._id || req.user.id;

    let extractedText = '';
    try {
      extractedText = await extractTextFromFile(filePath, mimetype, originalname);
    } catch (e) {
      extractedText = `Document: ${originalname}. (Text extraction fallback).`;
    }

    let doc;
    if (isSupabaseConnected()) {
      const { data, error } = await supabase.from('documents').insert([{
        user_id: String(userId),
        document_name: documentName,
        document_type: req.body.documentType || 'Legal Document',
        original_file_name: originalname,
        mime_type: mimetype,
        file_size: size,
        storage_path: filePath,
        extracted_text: extractedText,
        status: 'uploaded',
      }]).select().single();

      if (error) {
        const fakeId = 'doc_' + Date.now();
        doc = { _id: fakeId, id: fakeId, user_id: String(userId), document_name: documentName, document_type: 'Legal Document', original_file_name: originalname, mime_type: mimetype, file_size: size, storage_path: filePath, extracted_text: extractedText, status: 'uploaded', created_at: new Date() };
        memoryDocuments.set(fakeId, doc);
      } else {
        doc = { ...data, _id: data.id, documentName: data.document_name, documentType: data.document_type, originalFileName: data.original_file_name, mimeType: data.mime_type, fileSize: data.file_size, extractedText: data.extracted_text };
      }
    } else {
      const fakeId = 'doc_' + Date.now();
      doc = { _id: fakeId, id: fakeId, user_id: String(userId), documentName, documentType: 'Legal Document', originalFileName: originalname, mimeType: mimetype, fileSize: size, storagePath: filePath, extractedText, status: 'uploaded', createdAt: new Date() };
      memoryDocuments.set(fakeId, doc);
    }

    await logActivity(userId, `Uploaded document: ${documentName}`, 'upload');
    res.status(201).json({ success: true, message: 'Document uploaded successfully.', document: doc });
  } catch (err) { next(err); }
};

const getDocuments = async (req, res, next) => {
  try {
    const userId = String(req.user._id || req.user.id);
    let documents = [];

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('documents').select('*').eq('user_id', userId).order('created_at', { ascending: false });
      documents = (data || []).map((d) => ({ ...d, _id: d.id, documentName: d.document_name, documentType: d.document_type, originalFileName: d.original_file_name, mimeType: d.mime_type, fileSize: d.file_size, extractedText: d.extracted_text }));
    } else {
      documents = Array.from(memoryDocuments.values()).filter((d) => String(d.user_id || d.userId) === userId);
    }

    res.json({ success: true, documents });
  } catch (err) { next(err); }
};

const getDocumentById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);
    let document = null, analysis = null;

    if (isSupabaseConnected()) {
      const { data: doc } = await supabase.from('documents').select('*').eq('id', id).eq('user_id', userId).single();
      if (doc) {
        document = { ...doc, _id: doc.id, documentName: doc.document_name, documentType: doc.document_type, originalFileName: doc.original_file_name, mimeType: doc.mime_type, fileSize: doc.file_size, extractedText: doc.extracted_text };
        const { data: an } = await supabase.from('document_analyses').select('*').eq('document_id', id).single();
        if (an) analysis = { ...an, _id: an.id, importantClauses: an.important_clauses, riskyClauses: an.risky_clauses, recommendedActions: an.recommended_actions, confidenceScore: an.confidence_score, documentCategory: an.document_category };
      }
    } else {
      document = memoryDocuments.get(id);
      analysis = memoryAnalyses.get(id);
    }

    if (!document) return res.status(404).json({ success: false, message: 'Document not found.' });
    res.json({ success: true, document, analysis });
  } catch (err) { next(err); }
};

const analyzeDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);
    let doc = null;

    if (isSupabaseConnected()) {
      const { data } = await supabase.from('documents').select('*').eq('id', id).eq('user_id', userId).single();
      if (data) doc = { ...data, _id: data.id, documentName: data.document_name, extractedText: data.extracted_text, documentType: data.document_type };
    } else {
      doc = memoryDocuments.get(id);
    }

    if (!doc) return res.status(404).json({ success: false, message: 'Document not found.' });

    const analysisOutput = await docAnalysisAgent({ documentText: doc.extractedText || doc.extracted_text || '', userPrompt: req.body.prompt || '', documentMeta: doc });
    const riskOutput = await riskDetectionAgent({ documentText: doc.extractedText || doc.extracted_text || '' });

    const data2 = analysisOutput.data || {};
    const risks = riskOutput.data.riskBreakdown || data2.riskyClauses || [];

    let analysisRecord;
    const analysisPayload = {
      document_id: id,
      user_id: userId,
      document_category: data2.documentCategory || doc.documentType || doc.document_type || 'Legal Document',
      summary: data2.summary || 'Comprehensive legal analysis completed.',
      important_clauses: data2.importantClauses || [],
      risky_clauses: risks.length ? risks : data2.riskyClauses || [],
      recommended_actions: data2.recommendedActions || [],
      missing_clauses: data2.missingClauses || [],
      deadlines: data2.deadlines || [],
      penalties: data2.penalties || [],
      confidence_score: data2.confidenceScore || 0.95,
      generated_at: new Date(),
    };

    if (isSupabaseConnected()) {
      const { data: existing } = await supabase.from('document_analyses').select('id').eq('document_id', id).single();
      let result;
      if (existing) {
        const { data: updated } = await supabase.from('document_analyses').update(analysisPayload).eq('document_id', id).select().single();
        result = updated;
      } else {
        const { data: inserted } = await supabase.from('document_analyses').insert([analysisPayload]).select().single();
        result = inserted;
      }
      if (result) {
        analysisRecord = { ...result, _id: result.id, importantClauses: result.important_clauses, riskyClauses: result.risky_clauses, recommendedActions: result.recommended_actions, confidenceScore: result.confidence_score, documentCategory: result.document_category };
        await supabase.from('documents').update({ status: 'analyzed' }).eq('id', id);
      } else {
        analysisRecord = { _id: 'an_' + Date.now(), ...analysisPayload };
        memoryAnalyses.set(id, analysisRecord);
      }
    } else {
      analysisRecord = { _id: 'an_' + Date.now(), ...analysisPayload, importantClauses: analysisPayload.important_clauses, riskyClauses: analysisPayload.risky_clauses, recommendedActions: analysisPayload.recommended_actions, confidenceScore: analysisPayload.confidence_score, documentCategory: analysisPayload.document_category };
      memoryAnalyses.set(id, analysisRecord);
    }

    await logActivity(userId, `Analyzed document: ${doc.documentName || doc.document_name}`, 'analysis');
    res.json({ success: true, message: 'Document analyzed successfully.', analysis: analysisRecord });
  } catch (err) { next(err); }
};

const deleteDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = String(req.user._id || req.user.id);

    if (isSupabaseConnected()) {
      const { data: doc } = await supabase.from('documents').select('storage_path').eq('id', id).eq('user_id', userId).single();
      if (doc?.storage_path && fs.existsSync(doc.storage_path)) fs.unlinkSync(doc.storage_path);
      await supabase.from('documents').delete().eq('id', id).eq('user_id', userId);
      await supabase.from('document_analyses').delete().eq('document_id', id);
    } else {
      memoryDocuments.delete(id);
      memoryAnalyses.delete(id);
    }

    res.json({ success: true, message: 'Document deleted successfully.' });
  } catch (err) { next(err); }
};

module.exports = { uploadDocument, getDocuments, getDocumentById, analyzeDocument, deleteDocument };
