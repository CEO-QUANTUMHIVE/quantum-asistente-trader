# Quantum Voice Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Build a standalone TypeScript voice engine (`@quantumhive/voice-engine`) with 3 modes: voice cloning, live voice-to-voice, and text-to-voice — reusable across Quantum Assistant, web apps, and client agents.

**Architecture:** Provider-agnostic core with pluggable TTS/LLM/STT backends. Fish Audio (TTS + cloning), Groq (LLM + STT), with fallbacks to Edge TTS. WebSocket gateway for real-time duplex voice. HTTP API for text-to-voice batch generation.

**Tech Stack:** TypeScript strict, Node.js 20+, fish-audio-sdk, openai (Groq-compatible), ws, @msgpack/msgpack, vitest

## Global Constraints

- TypeScript strict mode, no `any` types
- Provider pattern: each backend implements a common interface
- Audio: PCM 16-bit little-endian, 24 kHz default (configurable)
- TDD: write test before implementation
- Each task ends with passing test + commit
- No secrets in code — all API keys via environment variables

---

## Tasks

### Task 1: Project Scaffolding

**Files:
- Create: `package.json`, `tsconfig.json`, `.env.example`
- Create: `src/index.ts` (stub), `src/types.ts` (empty)

**Steps:**
1. Create `package.json` with deps: fish-audio-sdk, openai, ws, @msgpack/msgpack. Dev: vitest, tsx, typescript.
2. Create `tsconfig.json` (strict, ES2022, ESNext modules, outDir dist).
3. Create `.env.example` with FISH_API_KEY, GROQ_API_KEY, provider selection.
4. Verify `npx tsc --noEmit` compiles.
5. Commit.

---

### Task 2: Core Types and Provider Interfaces

**Files:**
- Modify: `src/types.ts`
- Create: `src/providers/tts/base.ts`
- Create: `src/providers/llm/base.ts`
- Create: `src/providers/stt/base.ts`
- Create: `test/unit/types.test.ts`

**Interfaces:**
- `TTSRequest`, `TTSResponse`, `LLMMessage`, `LLMResponse`, `LLMStreamChunk`, `STTRequest`, `STTResponse`, `VoiceClone`, `CloneRequest`
- `ITTSProvider` (synthesize, synthesizeStream?, getAvailableVoices?)
- `ILLMProvider` (complete, stream)
- `ISTTProvider` (transcribe, transcribeStream?)

**Steps:**
1. Write failing test for types.
2. Run test — verify fail.
3. Define all types in `src/types.ts`.
4. Define provider interfaces.
5. Run test — verify pass.
6. Commit.

---

### Task 3: Config Loader

**Files:**
- Create: `src/config.ts`
- Create: `test/unit/config.test.ts`

**Steps:**
1. Write test: loads defaults, reads env vars, throws without keys.
2. Run — verify fail.
3. Implement `loadConfig()` reading FISH_API_KEY, GROQ_API_KEY, OPENAI_API_KEY.
4. Run — verify pass.
5. Commit.

---

### Task 4: Fish Audio TTS Provider

**Files:**
- Create: `src/providers/tts/fish-audio.ts`
- Create: `test/unit/providers/tts/fish-audio.test.ts`

**Steps:**
1. Mock `fish-audio-sdk`, write test for synthesize.
2. Run — verify fail.
3. Implement `FishAudioTTSProvider` with `synthesize()` and `synthesizeStream()`.
4. Run — verify pass.
5. Commit.

---

### Task 5: Groq LLM Provider

**Files:**
- Create: `src/providers/llm/groq.ts`
- Create: `test/unit/providers/llm/groq.test.ts`

**Steps:**
1. Mock `openai`, write test for complete + stream.
2. Run — verify fail.
3. Implement `GroqLLMProvider` using OpenAI client with Groq base URL.
4. Run — verify pass.
5. Commit.

---

### Task 6: Groq STT Provider

**Files:**
- Create: `src/providers/stt/groq.ts`
- Create: `test/unit/providers/stt/groq.test.ts`

**Steps:**
1. Mock, write test.
2. Run — verify fail.
3. Implement `GroqSTTProvider` using `audio.transcriptions.create`.
4. Run — verify pass.
5. Commit.

---

### Task 7: VoiceCloner

**Files:**
- Create: `src/modes/voice-cloner.ts`
- Create: `test/integration/voice-cloner.test.ts`

**Steps:**
1. Mock fish-audio-sdk model methods, write test for clone/list/delete.
2. Run — verify fail.
3. Implement `VoiceCloner` with `clone()`, `listClones()`, `deleteClone()`.
4. Run — verify pass.
5. Commit.

---

### Task 8: TextToVoice

**Files:**
- Create: `src/modes/text-to-voice.ts`
- Create: `test/integration/text-to-voice.test.ts`

**Steps:**
1. Write test for `generate()` with Fish Audio provider.
2. Run — verify fail.
3. Implement `TextToVoice` wrapping ITTSProvider.
4. Run — verify pass.
5. Commit.

---

### Task 9: Audio Utilities

**Files:**
- Create: `src/utils/audio.ts`
- Create: `test/unit/utils/audio.test.ts`

**Steps:**
1. Write test for `wrapWAV`, `mergeBuffers`, `resamplePCM`.
2. Run — verify fail.
3. Implement audio utilities.
4. Run — verify pass.
5. Commit.

---

### Task 10: Voice Activity Detection

**Files:**
- Create: `src/utils/vad.ts`
- Create: `test/unit/utils/vad.test.ts`

**Steps:**
1. Write test for EnergyVAD with silent/speech buffers.
2. Run — verify fail.
3. Implement `EnergyVAD`.
4. Run — verify pass.
5. Commit.

---

### Task 11: LiveVoiceGateway

**Files:**
- Create: `src/modes/live-gateway.ts`
- Create: `test/integration/live-gateway.test.ts`

**Steps:**
1. Write test: processUtterance → STT → LLM stream → TTS stream → audio chunks.
2. Run — verify fail.
3. Implement `LiveVoiceGateway` with pipeline parallelism (sentence-level TTS).
4. Run — verify pass.
5. Commit.

---

### Task 12: Edge TTS Fallback

**Files:**
- Create: `src/providers/tts/edge.ts`
- Create: `test/unit/providers/tts/edge.test.ts`

**Steps:**
1. Write test for EdgeTTSProvider.
2. Run — verify fail.
3. Implement using `edge-tts` CLI with es-AR-ElenaNeural default.
4. Run — verify pass.
5. Commit.

---

### Task 13: Factory + Public API

**Files:**
- Create: `src/factory.ts`
- Modify: `src/index.ts`
- Create: `examples/clone-voice.ts`, `examples/tts-batch.ts`, `examples/live-voice.ts`

**Steps:**
1. Write test for `createTTSProvider`, `createLLMProvider`.
2. Run — verify fail.
3. Implement factory functions and export all public types.
4. Run — verify pass.
5. Create examples.
6. Commit.

---

### Task 14: Integrate with Quantum Assistant

**Files:**
- Modify: `apps/desktop/package.json` (add dep)
- Create: `apps/desktop/electron/main/live/quantum-gateway.ts`
- Modify: `apps/desktop/electron/main/index.ts`

**Steps:**
1. Add `@quantumhive/voice-engine` to desktop package.
2. Create `QuantumGateway` wrapping `LiveVoiceGateway` with IPC events.
3. Wire IPC handlers: `voice:connect`, `voice:disconnect`, `voice:audio-in`.
4. Commit.

---

## Self-Review

- [x] All 3 voice modes: VoiceCloner, TextToVoice, LiveVoiceGateway
- [x] Provider pattern: Fish Audio, Groq, Edge swappable
- [x] WebSocket streaming for Fish Audio TTS (live mode)
- [x] Fish Audio voice cloning (10-15s reference)
- [x] Groq LLM streaming + STT
- [x] VAD for utterance detection
- [x] Audio utilities (WAV wrapping, resampling)
- [x] Each task: failing test -> implementation -> passing test -> commit
- [x] No placeholders (TBD, implement later, etc.)
