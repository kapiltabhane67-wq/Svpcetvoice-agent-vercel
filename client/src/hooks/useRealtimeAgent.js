import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiUrl } from '../lib.js';
import { createBrowserKnowledge, fetchBrowserKnowledge, knowledgeForVoiceTransport, KNOWLEDGE_TOOL } from '../voice/browserKnowledge.js';
import { createPlaybackCompletion } from '../voice/playbackCompletion.js';
import { createInputGate } from '../voice/inputGate.js';
import { LIVE_CONTEXT_COMPRESSION, LIVE_GENERATION_CONFIG, LIVE_INPUT_CONFIG, LIVE_SESSION_LIMITS } from '../voice/liveConfig.js';

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const ECHO_TAIL_MS = 250; // room echo outlives playback briefly
const initialLead = { name: '', phone: '', courseInterest: '', callback: null };
const LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
const WRAP_UP_NOTICE = '(Session notice, not from the visitor) This conversation closes in one minute because of the session time limit. After your current reply, briefly tell the visitor it will end in a minute and that they can start a new conversation any time.';
const unsupportedTranscriptScript = /[\u3040-\u30ff\u3100-\u312f\u31a0-\u31bf\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/u;

function transcriptForDisplay(text) {
  const value = String(text || '').trim();
  return unsupportedTranscriptScript.test(value) ? 'Please repeat that in English or Hindi.' : value;
}

function joinTranscript(existing, incoming) {
  const previous = existing.trim();
  const next = incoming.trim();
  if (!previous) return next;
  if (!next || previous.endsWith(next)) return previous;
  if (next.startsWith(previous)) return next;
  return /^[,.;:!?]/.test(next) ? `${previous}${next}` : `${previous} ${next}`;
}

const GEMINI_TOOLS = [{
  functionDeclarations: [
    {
      name: 'capture_lead',
      description: "Save an enquiry only after the caller explicitly requests or accepts saving it and their name, phone number, and course interest are known. Merely mentioning details is not consent.",
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          phone: { type: 'STRING' },
          courseInterest: { type: 'STRING' }
        },
        required: ['name', 'phone', 'courseInterest']
      }
    },
    {
      name: 'schedule_callback',
      description: 'Record a request for a human counselor callback after consent and the required contact details and requested date/time are known. This is not a confirmed appointment or checked staff availability.',
      parameters: {
        type: 'OBJECT',
        properties: {
          date: { type: 'STRING', description: "For example: 'tomorrow' or '18 August'." },
          time: { type: 'STRING', description: "For example: '4pm' or 'morning'." },
          reason: { type: 'STRING' }
        },
        required: ['date', 'time']
      }
    },
    KNOWLEDGE_TOOL,
    {
      name: 'navigate_website',
      description: 'Navigate the visitor to a public website section after they ask to view it. Never use this for the staff console.',
      parameters: {
        type: 'OBJECT',
        properties: {
          section: { type: 'STRING', description: 'One of: home, programs, admissions, campus, contact.' }
        },
        required: ['section']
      }
    },
    {
      name: 'begin_application',
      description: 'Start a secure admission application only after the visitor explicitly asks to apply and has provided their name, phone number, and course interest.',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          phone: { type: 'STRING' },
          email: { type: 'STRING' },
          courseInterest: { type: 'STRING' }
        },
        required: ['name', 'phone', 'courseInterest']
      }
    }
  ]
}];

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function pcm16Base64(samples, sourceRate) {
  const ratio = sourceRate / INPUT_SAMPLE_RATE;
  const targetLength = Math.max(1, Math.round(samples.length / ratio));
  const buffer = new ArrayBuffer(targetLength * 2);
  const view = new DataView(buffer);

  for (let index = 0; index < targetLength; index += 1) {
    const sourceIndex = index * ratio;
    const low = Math.floor(sourceIndex);
    const high = Math.min(low + 1, samples.length - 1);
    const blend = sourceIndex - low;
    const value = Math.max(-1, Math.min(1, samples[low] * (1 - blend) + samples[high] * blend));
    view.setInt16(index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }

  return bytesToBase64(new Uint8Array(buffer));
}

function pcm24kFromBase64(data) {
  const binary = atob(data);
  const result = new Float32Array(Math.floor(binary.length / 2));
  for (let index = 0; index < result.length; index += 1) {
    const sample = (binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8));
    result[index] = (sample >= 0x8000 ? sample - 0x10000 : sample) / 0x8000;
  }
  return result;
}

export function useRealtimeAgent() {
  const [status, setStatus] = useState('idle');
  const [transcript, setTranscript] = useState([]);
  const [lead, setLead] = useState(initialLead);
  const [error, setError] = useState('');
  const [voiceState, setVoiceState] = useState('idle');
  const socketRef = useRef(null);
  const connectionEpochRef = useRef(0);
  const knowledgeRef = useRef(null);
  const liveRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const inputSourceRef = useRef(null);
  const processorRef = useRef(null);
  const silenceGainRef = useRef(null);
  const playbackSourcesRef = useRef(new Set());
  const playbackCompletionRef = useRef(null);
  if(!playbackCompletionRef.current)playbackCompletionRef.current=createPlaybackCompletion({onComplete:()=>{
    setVoiceState('listening');
    window.dispatchEvent(new CustomEvent('svpcet:playback-complete'));
  }});
  const nextPlaybackTimeRef = useRef(0);
  const playbackAnalyserRef = useRef(null);
  const echoGuardUntilRef = useRef(0);
  const manualCloseRef = useRef(false);
  const callRef = useRef(null);
  const transcriptRef = useRef([]);
  const leadRef = useRef(initialLead);
  const activeTranscriptRef = useRef({ you: null, aanya: null });

  const addLine = useCallback((speaker, text, streaming = false) => {
    if (!text?.trim()) return;
    setTranscript((previous) => {
      const activeKey = streaming ? activeTranscriptRef.current[speaker] : null;
      const activeIndex = activeKey ? previous.findIndex((line) => line.key === activeKey) : -1;
      const next = activeIndex >= 0
        ? previous.map((line, index) => index === activeIndex ? { ...line, text: joinTranscript(line.text, text) } : line)
        : [...previous, { speaker, text: text.trim(), key: `${speaker}-${Date.now()}-${Math.random()}` }];
      if (streaming && activeIndex < 0) activeTranscriptRef.current[speaker] = next.at(-1).key;
      transcriptRef.current = next;
      return next;
    });
  }, []);

  const finishTranscript = useCallback((speaker) => {
    activeTranscriptRef.current[speaker] = null;
  }, []);

  const endCallLog = useCallback(async (outcome) => {
    if (!callRef.current) return;
    const call = callRef.current;
    callRef.current = null;
    try {
      await api('/api/calls/end', {
        method: 'POST',
        body: JSON.stringify({
          id: call.id,
          outcome,
          transcript: transcriptRef.current,
          leadCaptured: Boolean(leadRef.current.name && leadRef.current.phone)
        })
      });
    } catch (err) {
      console.warn('Could not finish call log:', err.message);
    }
  }, []);

  const clearPlayback = useCallback(() => {
    playbackCompletionRef.current.reset();
    playbackSourcesRef.current.forEach((source) => {
      try { source.stop(); } catch { /* source may have already finished */ }
    });
    playbackSourcesRef.current.clear();
    if (audioContextRef.current) nextPlaybackTimeRef.current = audioContextRef.current.currentTime;
  }, []);

  const releaseAudio = useCallback(() => {
    clearPlayback();
    if (processorRef.current?.port) processorRef.current.port.onmessage = null;
    processorRef.current?.disconnect();
    inputSourceRef.current?.disconnect();
    silenceGainRef.current?.disconnect();
    processorRef.current = null;
    inputSourceRef.current = null;
    silenceGainRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const context = audioContextRef.current;
    audioContextRef.current = null;
    playbackAnalyserRef.current = null;
    echoGuardUntilRef.current = 0;
    if (context && context.state !== 'closed') context.close().catch(() => {});
  }, [clearPlayback]);

  const stop = useCallback(async (outcome = 'completed') => {
    connectionEpochRef.current += 1;
    manualCloseRef.current = true;
    knowledgeRef.current?.dispose();
    knowledgeRef.current = null;
    liveRef.current?.timers.forEach(clearTimeout);
    try { liveRef.current?.pending?.close(1000, 'Call ended'); } catch { /* already closed */ }
    liveRef.current = null;
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Call ended');
    releaseAudio();
    await endCallLog(outcome);
    setStatus('idle');
    setVoiceState('idle');
  }, [endCallLog, releaseAudio]);

  const saveTool = useCallback(async (name, args, mode) => {
    try {
      if (name === 'capture_lead') {
        const saved = await api('/api/leads', {
          method: 'POST',
          body: JSON.stringify({ ...args, mode, callId: callRef.current?.id })
        });
        const next = { ...leadRef.current, ...saved };
        leadRef.current = next;
        setLead(next);
        return 'Lead saved successfully. Thank the caller and offer a human callback if useful.';
      }
      if (name === 'schedule_callback') {
        const saved = await api('/api/leads/callbacks', {
          method: 'POST',
          body: JSON.stringify({ ...args, name: leadRef.current.name, phone: leadRef.current.phone, leadId: leadRef.current.id, callId: callRef.current?.id })
        });
        const next = { ...leadRef.current, ...saved, callback: saved.callback };
        leadRef.current = next;
        setLead(next);
        return 'Callback request recorded. Explain the requested date and time, and that staff availability and the appointment are not confirmed.';
      }
      if (name === 'navigate_website') {
        const aliases = { home: 'home', programs: 'programs', admissions: 'admissions', campus: 'campus', 'campus life': 'campus', contact: 'contact' };
        const requested = String(args.section || '').trim().toLowerCase();
        const sectionId = aliases[requested];
        const target = sectionId ? document.getElementById(sectionId) : null;
        if (!target) return 'That section is not available. Offer home, programs, admissions, campus, or contact.';
        window.history.replaceState(null, '', `#${sectionId}`);
        target.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        return `Navigation completed. The visitor is now at the ${sectionId} section.`;
      }
      if (name === 'begin_application') {
        const draft = await api('/api/applications/draft', {
          method: 'POST',
          body: JSON.stringify({ ...args, source: 'web_voice', callSid: callRef.current?.id || null })
        });
        setTimeout(() => window.location.assign(draft.uploadUrl), 700);
        return 'The secure application form is ready. Tell the visitor it is opening now and that they can upload their documents there.';
      }
    } catch (err) {
      setError(`We could not save that detail: ${err.message}`);
      return 'The operation failed or its outcome could not be confirmed. Explain this accurately. Do not claim it was saved or promise counselor follow-up. Do not retry automatically because the outcome may be uncertain.';
    }
    return 'Tool completed.';
  }, []);

  const playAudio = useCallback((base64Audio) => {
    const context = audioContextRef.current;
    if (!context || !base64Audio) return;
    const samples = pcm24kFromBase64(base64Audio);
    const buffer = context.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    // The analyser reports how loud the agent currently is, so the input gate can
    // tell its echo apart from the visitor's voice.
    if (!playbackAnalyserRef.current || playbackAnalyserRef.current.context !== context) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.connect(context.destination);
      playbackAnalyserRef.current = analyser;
    }
    source.connect(playbackAnalyserRef.current);
    const startAt = Math.max(context.currentTime + 0.03, nextPlaybackTimeRef.current);
    source.start(startAt);
    nextPlaybackTimeRef.current = startAt + buffer.duration;
    playbackSourcesRef.current.add(source);
    playbackCompletionRef.current.audio();
    source.onended = () => {
      if(!playbackSourcesRef.current.delete(source))return;
      echoGuardUntilRef.current = performance.now() + ECHO_TAIL_MS;
      playbackCompletionRef.current.drained(playbackSourcesRef.current.size);
    };
    setVoiceState('speaking');
  }, []);

  const connect = useCallback(async (mode = 'inbound') => {
    const connectionEpoch = connectionEpochRef.current + 1;
    await stop('abandoned');
    if (connectionEpoch !== connectionEpochRef.current) return;
    manualCloseRef.current = false;
    setStatus('connecting');
    setError('');
    setTranscript([]);
    transcriptRef.current = [];
    activeTranscriptRef.current = { you: null, aanya: null };
    setLead(initialLead);
    leadRef.current = initialLead;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not support microphone access. Use a current Chrome, Edge, or Safari browser.');
      }
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('This browser does not support live audio playback. Use a current Chrome, Edge, or Safari browser.');

      const session = await api(`/api/session?mode=${mode}`);
      if (connectionEpoch !== connectionEpochRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (connectionEpoch !== connectionEpochRef.current) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      if (!session?.token || !session?.model || !session?.instructions) throw new Error('The server did not return a usable Gemini voice session.');

      const context = new AudioContextClass();
      audioContextRef.current = context;
      await context.resume();
      if (connectionEpoch !== connectionEpochRef.current) return;
      const input = context.createMediaStreamSource(stream);
      const silent = context.createGain();
      silent.gain.value = 0;
      inputSourceRef.current = input;
      silenceGainRef.current = silent;

      let microphoneNode;
      try {
        if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('AudioWorklet is unavailable.');
        await context.audioWorklet.addModule(new URL('../audio/microphone-processor.js', import.meta.url));
        if (connectionEpoch !== connectionEpochRef.current) return;
        microphoneNode = new AudioWorkletNode(context, 'radiant-microphone-processor', { channelCount: 1, channelCountMode: 'explicit' });
        microphoneNode.port.onmessage = ({ data }) => sendMicrophoneAudio(new Float32Array(data));
      } catch (err) {
        console.warn('Using compatibility microphone capture:', err.message);
        microphoneNode = context.createScriptProcessor(4096, 1, 1);
        microphoneNode.onaudioprocess = ({ inputBuffer }) => sendMicrophoneAudio(inputBuffer.getChannelData(0));
      }
      processorRef.current = microphoneNode;
      input.connect(microphoneNode);
      microphoneNode.connect(silent);
      silent.connect(context.destination);

      const active = () => connectionEpoch === connectionEpochRef.current;
      const knowledge = createBrowserKnowledge({
        timeoutMs:10000,
        query: (question, conversationContext, signal) => fetchBrowserKnowledge(apiUrl('/api/knowledge/query'), question, conversationContext, signal),
        display: (text, _knowledgeStatus, streaming = false) => { if (!active()) return; if (!streaming) finishTranscript('aanya'); addLine('aanya', text, streaming); },
        release: playAudio,
        clearPlayback
      });
      knowledgeRef.current = knowledge;
      // One conversation may span several WebSocket connections: Gemini closes each
      // connection after about 10 minutes, and the resume handle carries the
      // conversation over to a fresh connection.
      const live = { resumeHandle: null, resuming: false, pending: null, timers: [] };
      liveRef.current = live;

      const inputGate = createInputGate();
      const analyserBuffer = new Float32Array(1024);
      const outputLevel = () => {
        const analyser = playbackAnalyserRef.current;
        if (!analyser) return 0;
        analyser.getFloatTimeDomainData(analyserBuffer);
        let sum = 0;
        for (let index = 0; index < analyserBuffer.length; index += 1) sum += analyserBuffer[index] * analyserBuffer[index];
        return Math.sqrt(sum / analyserBuffer.length);
      };

      const sendMicrophoneAudio = (samples) => {
        const socket = socketRef.current;
        if (!socket?.ready || socket.readyState !== WebSocket.OPEN || !samples?.length) return;
        try {
          const mode = playbackSourcesRef.current.size > 0 ? 'playing' : (performance.now() < echoGuardUntilRef.current ? 'tail' : 'idle');
          for (const piece of inputGate.process(samples, { sampleRate: context.sampleRate, mode, outputLevel: mode === 'idle' ? 0 : outputLevel() })) {
            socket.send(JSON.stringify({
              realtimeInput: {
                audio: { data: pcm16Base64(piece, context.sampleRate), mimeType: 'audio/pcm;rate=16000' }
              }
            }));
          }
        } catch (err) {
          console.warn('Could not send microphone audio:', err);
        }
      };

      const failConnection = (reason) => {
        if (!active()) return;
        connectionEpochRef.current += 1;
        live.timers.forEach(clearTimeout);
        knowledge.dispose();
        socketRef.current = null;
        setStatus('disconnected');
        setVoiceState('idle');
        setError(reason || 'Connection lost. Your saved details remain safe — reconnect to continue.');
        releaseAudio();
        endCallLog('failed');
      };

      const resume = async () => {
        if (live.resuming || !live.resumeHandle || !active()) return;
        live.resuming = true;
        try {
          const next = await api(`/api/session?mode=${mode}`);
          if (active()) openSocket(next, true);
        } catch {
          live.resuming = false;
          failConnection('The conversation could not be continued. Please click Try again.');
        }
      };

      const openSocket = (liveSession, resuming) => {
        const socket = new WebSocket(LIVE_URL + encodeURIComponent(liveSession.token));
        socket.ready = false;
        socket.onopen = () => {
          socket.send(JSON.stringify({
            setup: {
              model: `models/${liveSession.model}`,
              generationConfig: LIVE_GENERATION_CONFIG,
              realtimeInputConfig: LIVE_INPUT_CONFIG,
              systemInstruction: { parts: [{ text: liveSession.instructions }] },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              contextWindowCompression: LIVE_CONTEXT_COMPRESSION,
              sessionResumption: resuming ? { handle: live.resumeHandle } : {},
              tools: GEMINI_TOOLS
            }
          }));
        };
        let messageQueue = Promise.resolve();
        socket.onmessage = event => { messageQueue = messageQueue.then(() => handleMessage(socket, event)).catch(() => {}); };
        socket.onerror = () => {
          if (socketRef.current !== socket || !active()) return;
          setError('The Gemini Live connection had a problem. Check your connection and API access, then reconnect.');
        };
        socket.onclose = (event) => {
          if (manualCloseRef.current || socket.retired || !active()) return;
          // The connection being replaced may close before its successor is ready.
          if (socketRef.current === socket && live.resuming) return;
          // A dropped connection is resumed; a resume that fails ends the call.
          if (socketRef.current === socket && live.resumeHandle) { void resume(); return; }
          failConnection(event.reason);
        };
        if (resuming) live.pending = socket; else socketRef.current = socket;
        return socket;
      };

      const takeOver = (socket) => {
        const previous = socketRef.current;
        socketRef.current = socket;
        socket.ready = true;
        live.resuming = false;
        live.pending = null;
        if (previous && previous !== socket) {
          previous.retired = true;
          try { previous.close(1000, 'Conversation resumed'); } catch { /* already closed */ }
        }
        setStatus('connected');
      };

      const startSessionTimers = () => {
        live.timers.push(
          setTimeout(() => {
            const current = socketRef.current;
            if (active() && current?.readyState === WebSocket.OPEN) current.send(JSON.stringify({ realtimeInput: { text: WRAP_UP_NOTICE } }));
          }, LIVE_SESSION_LIMITS.wrapUpMs),
          setTimeout(async () => {
            if (!active()) return;
            await stop('completed');
            setStatus('disconnected');
            setError('This conversation reached its 30-minute limit. Click Try again to start a new one.');
          }, LIVE_SESSION_LIMITS.maxMs)
        );
      };

      const pendingToolCancellations = new Map();
      const handleMessage = async (socket, { data }) => {
        try {
          const rawMessage = typeof data === 'string' ? data : await data.text();
          if (!active() || socket.retired) return;
          const message = JSON.parse(rawMessage);
          if (message.sessionResumptionUpdate?.resumable && message.sessionResumptionUpdate.newHandle) {
            live.resumeHandle = message.sessionResumptionUpdate.newHandle;
          }
          if (message.goAway) { void resume(); return; }
          if (message.setupComplete) {
            if (socketRef.current !== socket) { takeOver(socket); return; }
            socket.ready = true;
            setStatus('connected');
            setVoiceState('listening');
            api('/api/calls/start', { method: 'POST', body: JSON.stringify({ mode }) })
              .then((call) => { callRef.current = call; })
              .catch((err) => setError(`Voice connected, but call logging is unavailable: ${err.message}`));
            startSessionTimers();
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({
                realtimeInput: { text: 'Start the call now using the required opening line, then wait warmly for the caller.' }
              }));
            }
            return;
          }
          if (socketRef.current !== socket) return;
          if (message.error) {
            setError(message.error.message || 'Gemini reported a voice-session problem. Please reconnect.');
            return;
          }
          for (const id of message.toolCallCancellation?.ids || []) for (const batch of pendingToolCancellations.values()) {
            if (!batch.ids.has(id)) continue;
            batch.cancelled.add(id);
            if (batch.knowledgeIds.has(id) && knowledge.snapshot().turnId === batch.turnId) knowledge.interrupt();
          }
          const content = message.serverContent;
          if (content?.interrupted) {
            knowledge.interrupt();
            clearPlayback();
            finishTranscript('you');
            finishTranscript('aanya');
            setVoiceState('listening');
          }
          if (content?.inputTranscription?.text || content?.inputTranscription?.finished) {
            finishTranscript('aanya');
            knowledge.input(content.inputTranscription.text || '', Boolean(content.inputTranscription.finished));
            addLine('you', transcriptForDisplay(content.inputTranscription.text), true);
          }
          if (message.toolCall?.functionCalls?.length) {
            const cancelled = new Set();
            const responses = Promise.all(message.toolCall.functionCalls.map(async (call) => ({
              name: call.name, id: call.id,
              response: { result: call.name === 'query_svpcet_knowledge'
                ? await knowledge.lookup(call.args?.question, { resetContext: call.args?.resetContext === true, applicantQualification: call.args?.applicantQualification, replacePreviousAnswers:call.args?.replacePreviousAnswers===true })
                : await saveTool(call.name, call.args || {}, mode) }
            })));
            // A tool-first turn can establish its identity during lookup().
            const turnId = knowledge.snapshot().turnId;
            const batchId = Symbol('tool-batch');
            pendingToolCancellations.set(batchId, { turnId, cancelled,
              ids: new Set(message.toolCall.functionCalls.map(call => call.id)),
              knowledgeIds: new Set(message.toolCall.functionCalls.filter(call => call.name === 'query_svpcet_knowledge').map(call => call.id)) });
            void responses.then(functionResponses => {
              if (socketRef.current !== socket || knowledge.snapshot().turnId !== turnId) return;
              const delivered = functionResponses.filter(item => !cancelled.has(item.id) && item.response.result !== null);
              if (delivered.length && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ toolResponse: { functionResponses: delivered.map(item=>item.name==='query_svpcet_knowledge'?
                  {...item,response:{result:knowledgeForVoiceTransport(item.response.result)}}:item) } }));
                knowledge.toolResponseSent(turnId);
              }
            }).catch(() => {
              if (socketRef.current === socket) setError('I could not finish checking that. Please ask again.');
            }).finally(() => pendingToolCancellations.delete(batchId));
          }
          content?.modelTurn?.parts?.forEach((part) => {
            finishTranscript('you');
            if (part.inlineData?.data) knowledge.audio(part.inlineData.data);
          });
          if (content?.outputTranscription?.text) {
            finishTranscript('you');
            knowledge.output(content.outputTranscription.text);
          }
          if ((content?.generationComplete || content?.turnComplete) && knowledge.complete()) {
            playbackCompletionRef.current.generated(playbackSourcesRef.current.size);
            window.dispatchEvent(new CustomEvent('svpcet:turn-complete'));
            finishTranscript('you'); finishTranscript('aanya');
            if (playbackSourcesRef.current.size === 0) setVoiceState('listening');
          }
        } catch (err) {
          console.warn('Gemini Live event could not be processed:', err);
        }
      };

      openSocket(session, false);
    } catch (err) {
      if (connectionEpoch !== connectionEpochRef.current) return;
      await stop('failed');
      const denied = err.name === 'NotAllowedError' || /permission/i.test(err.message);
        setError(denied ? 'Microphone access was denied. Enable microphone permission in your browser site settings, then click Try again.' : (err.message || 'Could not connect to Master Mrunmay.'));
      setStatus('disconnected');
      setVoiceState('idle');
    }
  }, [addLine, clearPlayback, endCallLog, finishTranscript, playAudio, releaseAudio, saveTool, stop]);

  useEffect(() => () => { stop('abandoned'); }, [stop]);
  return { status, transcript, lead, error, voiceState, connect, stop };
}
