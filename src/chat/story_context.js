// chat/story_context.js
//
// Story mode — per-thread "write fiction, not a chatbot reply" steering.
//
// This is the lean, native replacement for the standalone story-writer
// add-on that floated a separate Projects→Chapters→Scenes→Cast manager
// and its own storage on top of the page. We don't need any of that: the
// Perchance thread already holds the cast (character definitions are
// injected by upstream), and every other "inject text into the AI
// context" feature already rides the shared aiTextPlugin patch in
// chat/stop_generating.js via a buildXBlock() function.
//
// So story mode is just:
//   - per-thread scene settings (settings.storyByThread[threadId])
//   - a buildStoryBlock() registered in the injection pipeline
//   - a Story tab in the Context Editor modal (chat/context_editor.js)
//
// It contributes a [STORY WRITER CONTEXT] block only when the user has
// enabled story mode for the current thread, so ordinary chat threads
// are untouched.
//
// Storage: settings.storyByThread = { [threadId]: {
//   enabled, location, objective, conflict, responseMode, focus,
//   sharedFacts, notes
// } }

import { loadSettings, saveSettings } from '../profile/settings_store.js';

// Field metadata drives the Story tab UI in context_editor.js, so the
// two never drift apart. `multiline` picks textarea vs input.
export const STORY_FIELDS = Object.freeze([
  { key: 'location',   label: 'Location',                        multiline: false,
    placeholder: 'A rain-slick harbor at dusk' },
  { key: 'objective',  label: 'Immediate objective',            multiline: true,
    placeholder: 'Get the manifest before the ship sails' },
  { key: 'conflict',   label: 'Conflict / pressure',            multiline: true,
    placeholder: 'The harbormaster already suspects them' },
  { key: 'focus',      label: 'Focus character (optional)',     multiline: false,
    placeholder: 'Name of the character to foreground' },
  { key: 'sharedFacts',label: 'Shared facts everyone present knows', multiline: true,
    placeholder: 'The bridge is out. The duke is dead.' },
  { key: 'notes',      label: 'Authorial scene notes / constraints', multiline: true,
    placeholder: 'Keep it tense. No resolution this scene.' },
]);

export const RESPONSE_MODES = Object.freeze([
  { value: 'narrator', label: 'Narrator continuation' },
  { value: 'auto',     label: 'Automatic speaker' },
  { value: 'ensemble', label: 'Ensemble scene' },
  { value: 'selected', label: 'Focus character' },
]);

function emptyStory() {
  return {
    enabled: false,
    location: '',
    objective: '',
    conflict: '',
    responseMode: 'narrator',
    focus: '',
    sharedFacts: '',
    notes: '',
  };
}

/** Read the story settings for a thread. Never throws. */
export function loadStory(threadId) {
  try {
    if (threadId == null) return emptyStory();
    const s = loadSettings();
    const map = (s && s.storyByThread) || {};
    return { ...emptyStory(), ...(map[String(threadId)] || {}) };
  } catch { return emptyStory(); }
}

/** Persist story settings for a thread. Never throws. */
export function saveStory(threadId, data) {
  try {
    if (threadId == null) return;
    const s = loadSettings();
    if (!s.storyByThread) s.storyByThread = {};
    const merged = { ...emptyStory(), ...data };
    // Drop empty threads so the store doesn't accrete blank entries.
    const hasContent = merged.enabled ||
      STORY_FIELDS.some((f) => String(merged[f.key] || '').trim());
    if (hasContent) s.storyByThread[String(threadId)] = merged;
    else delete s.storyByThread[String(threadId)];
    saveSettings(s);
  } catch { /* non-fatal */ }
}

function responseModeLine(mode, focus) {
  const name = String(focus || '').trim();
  if (mode === 'selected' && name) {
    return 'Response mode: primarily write ' + name + '\'s next meaningful ' +
      'contribution, with only enough narration and other-character action ' +
      'to keep the scene coherent.';
  }
  if (mode === 'ensemble') {
    return 'Response mode: advance the scene through several relevant ' +
      'characters without forcing every present character to speak.';
  }
  if (mode === 'auto') {
    return 'Response mode: choose the character or characters whose response ' +
      'most naturally advances the scene.';
  }
  return 'Response mode: narrator continuation. Write coherent prose and ' +
    'dialogue for the present cast as needed.';
}

/**
 * Build the story-context block for AI injection. Returns '' unless story
 * mode is enabled for the current thread. Called from the aiTextPlugin
 * monkey-patch in chat/stop_generating.js.
 */
export function buildStoryBlock() {
  try {
    const threadId = window.currentChatId;
    if (threadId == null) return '';
    const st = loadStory(threadId);
    if (!st.enabled) return '';

    const lines = [];
    lines.push('');
    lines.push('[STORY WRITER CONTEXT]');
    lines.push('Continue a work of fiction rather than producing a one-character chatbot reply.');
    lines.push('Preserve established continuity. Do not invent setting facts, histories, motives, relationships, terminology, or translations that are not supplied by the user, the character definitions, or the conversation.');
    lines.push('Keep each character\'s voice, knowledge, motives, and reactions distinct.');
    lines.push('Do not force every present character to react or speak. Allow silence, interruption, divided attention, mistakes, and misunderstandings.');
    lines.push('Use subtext. Do not explain every emotion, gesture, or implication.');
    lines.push('Avoid repetitive body-language beats, inflated scene length, and summaries of what just happened.');

    const focus = String(st.focus || '').trim();
    if (focus) {
      lines.push('Viewpoint / focal character: ' + focus + '. Keep interior access primarily limited to this character unless omniscient narration is explicitly requested.');
    }
    if (String(st.location || '').trim())  lines.push('Location: ' + st.location.trim());
    if (String(st.objective || '').trim()) lines.push('Immediate objective: ' + st.objective.trim());
    if (String(st.conflict || '').trim())  lines.push('Conflict or pressure: ' + st.conflict.trim());

    lines.push(responseModeLine(st.responseMode, focus));

    if (String(st.sharedFacts || '').trim()) {
      lines.push('\nSHARED FACTS KNOWN TO EVERYONE PRESENT:\n' + st.sharedFacts.trim());
    }
    if (String(st.notes || '').trim()) {
      lines.push('\nAUTHORIAL SCENE NOTES / CONSTRAINTS:\n' + st.notes.trim());
    }

    lines.push('\nKnowledge discipline: narrator knowledge is not automatically character knowledge. Treat secrets, suspicions, false beliefs, and confirmed facts as different categories.');
    lines.push('[END STORY WRITER CONTEXT]');

    return lines.join('\n');
  } catch { return ''; }
}
