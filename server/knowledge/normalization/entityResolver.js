import { ENTITY_DEFINITIONS } from './lexicon.js';
import { tokenize, tokensMatchAt } from './text.js';

function aliasKey(tokens) {
  return tokens.join('\u001f');
}

function buildAliasIndex(definitions) {
  const index = new Map();
  let maxTokens = 1;
  for (const definition of definitions) {
    for (const alias of definition.aliases) {
      const aliasTokens = tokenize(alias);
      maxTokens = Math.max(maxTokens, aliasTokens.length);
      const key = aliasKey(aliasTokens);
      const existing = index.get(key) || [];
      existing.push(definition);
      index.set(key, existing);
    }
  }
  return { index, maxTokens };
}

const INDEXES = Object.freeze(Object.fromEntries(
  Object.entries(ENTITY_DEFINITIONS).map(([dimension, definitions]) => [
    dimension,
    buildAliasIndex(definitions)
  ])
));

function findMentions(tokens, dimension) {
  const { index, maxTokens } = INDEXES[dimension];
  const mentions = [];
  for (let start = 0; start < tokens.length; start += 1) {
    let matched = false;
    for (let length = Math.min(maxTokens, tokens.length - start); length >= 1; length -= 1) {
      const phraseTokens = tokens.slice(start, start + length);
      const candidates = index.get(aliasKey(phraseTokens));
      if (!candidates || !tokensMatchAt(tokens, phraseTokens, start)) continue;
      mentions.push({
        dimension,
        start,
        end: start + length,
        alias: phraseTokens.join(' '),
        candidates
      });
      start += length - 1;
      matched = true;
      break;
    }
    if (matched) continue;
  }
  return mentions;
}

function filterByProgramme(candidates, programme, strictProgramme) {
  if (!programme) return candidates;
  const compatible = candidates.filter((candidate) => {
    if (!candidate.programmes) return true;
    return new Set(candidate.programmes).has(programme);
  });
  return compatible.length || strictProgramme ? compatible : candidates;
}

function uniqueCandidates(mentions, programme, strictProgramme) {
  const byCanonical = new Map();
  for (const mention of mentions) {
    for (const candidate of filterByProgramme(mention.candidates, programme, strictProgramme)) {
      byCanonical.set(candidate.canonical, candidate);
    }
  }
  return [...byCanonical.values()];
}

export function resolveEntityDimension({
  tokens,
  dimension,
  correction = false,
  programme = null,
  strictProgramme = false
}) {
  const mentions = findMentions(tokens, dimension);
  if (!mentions.length) return { value: null, mentions: [], ambiguity: null, definition: null };

  const consideredMentions = correction ? [mentions[mentions.length - 1]] : mentions;
  const candidates = uniqueCandidates(consideredMentions, programme, strictProgramme);
  if (candidates.length === 1) {
    return {
      value: candidates[0].canonical,
      mentions,
      ambiguity: null,
      definition: candidates[0]
    };
  }

  return {
    value: null,
    mentions,
    definition: null,
    ambiguity: {
      dimension,
      alias: consideredMentions.map(({ alias }) => alias).join(' / '),
      candidates: candidates.map(({ canonical }) => canonical).sort(),
      reason: candidates.length > 1 ? 'multiple_canonical_matches' : 'incompatible_programme_context'
    }
  };
}

export function resolveEntities(tokens, { correction = false, contextProgramme = null } = {}) {
  let programResult = resolveEntityDimension({ tokens, dimension: 'program', correction });
  // A named M.Tech specialization must take precedence over generic engineering.
  if(!programResult.mentions.length && tokens.some(t=>t==='engineering') && !findMentions(tokens,'branch').length) {
    const definition=ENTITY_DEFINITIONS.program.find(p=>p.canonical==='btech');
    programResult={value:'btech',mentions:[],ambiguity:null,definition};
  }
  const resolved = {};
  const definitions = {};
  const ambiguities = [];
  const mentions = {};

  if (programResult.value) {
    resolved.program = programResult.value;
    definitions.program = programResult.definition;
  }
  if (programResult.ambiguity) ambiguities.push(programResult.ambiguity);
  mentions.program = programResult.mentions;

  for (const dimension of Object.keys(ENTITY_DEFINITIONS)) {
    if (dimension === 'program') continue;
    const result = resolveEntityDimension({
      tokens,
      dimension,
      correction,
      programme: resolved.program || contextProgramme,
      strictProgramme: Boolean(resolved.program)
    });
    if (result.value) {
      resolved[dimension] = result.value;
      definitions[dimension] = result.definition;
    }
    if (result.ambiguity) ambiguities.push(result.ambiguity);
    mentions[dimension] = result.mentions;
  }

  return { resolved, definitions, ambiguities, mentions };
}
