# Voice Ask the Match

Quick Ask and the full Assistant share an editable draft, one conversation and the same RTK Query mutation. The browser needs a secure context (HTTPS or localhost) and either `SpeechRecognition` or `webkitSpeechRecognition`. Recognition defaults to Indian English (`en-IN`). Support for recognition, the language and audio playback varies independently by browser, device and policy.

## Privacy and controls

Select the microphone to request recognition. The browser may send audio to its speech provider and may require a network connection. Krikbuzz does not store microphone audio or send it to the application server. The existing API receives the reviewed question text only when submitted.

- **Listening** shows interim words. Stop finishes the utterance. Cancel discards it and keeps the original draft.
- **Processing** waits for the browser to finish. A missing completion event times out after ten seconds. Leaving the input, changing matches or changing simulator runs cancels active recognition.
- **Review** appends the final transcript to the draft, capped at the existing 500-character limit with a warning if truncated. Edit it before sending. Assistant suggestions remain separate explicit submissions.
- **Retry** is available after a microphone or service error. Allow microphone access in the site's browser settings if permission was denied. Typing works without speech support.
- **Read aloud** uses optional browser speech synthesis only on request. Stop playback, select another answer or start listening to end playback.

## Manual hardware check

With local PostgreSQL, Redis and a populated demo match, start the API and frontend from the repository root in separate terminals. Keep Gemini disabled for this check.

```powershell
$env:AI_COMMENTARY_ENABLED = "false"
npm --prefix server run dev
```

```powershell
npm --prefix client run dev
```

1. Open the Vite localhost URL in a compatible browser. Confirm the page loads without a microphone prompt. On a phone, use HTTPS. A plain HTTP LAN address may lack a secure context.
2. In Quick Ask select the microphone and allow access. Say “Who is the highest run scorer?” Select Stop if the browser is still listening.
3. Review and edit the text. Confirm the network panel shows no assistant request until Send. Submit once and inspect the single `POST /api/matches/demo/ai/ask` request. Check the answer and its evidence.
4. In Assistant, type a partial draft, listen again and cancel. Check that the original draft remains. Switch tabs while listening and confirm microphone use ends.
5. Deny permission and confirm the instructions and typing fallback. Restore permission through site settings and retry. Test keyboard focus and reduced motion.
6. If Read aloud is offered, select it and then start voice input. Check that playback stops before dictation begins.

## Verification and files

Run `npm --prefix client test -- src/tests/voice.test.tsx` for mocked recognition and playback tests. The Chromium checks used mocked recognition, the production frontend, a real local API, simulator, PostgreSQL, Redis and WebSocket. They cover layout widths of 320, 360, 390, 430, 768, 1024 and 1440 pixels. The UI and request path were exercised without a real microphone, provider transcription or audible playback.

[Idle](screenshots/voice-idle.png) · [Listening](screenshots/voice-listening.png) · [Transcript](screenshots/voice-transcript.png) · [Response](screenshots/voice-response.png) · [Permission denied](screenshots/voice-error.png) · [Mobile input](screenshots/voice-mobile.png) · [Mobile Assistant](screenshots/voice-mobile-assistant.png)

| File | Responsibility |
| --- | --- |
| `client/src/components/assistant/useSpeechRecognition.ts` | Browser detection, guarded session, transcript events, fallback messages and cleanup |
| `client/src/components/assistant/useAnswerSpeech.ts` | Optional read-aloud lifecycle |
| `client/src/components/assistant/MatchAssistant.tsx` | Shared form, consent notice, editable draft, single submission and playback controls |
| `client/src/tests/voice.test.tsx` | Mocked API and form integration regressions |
| `README.md`, `docs/dashboard-redesign.md`, `docs/voice.md` | Usage, feature history and hardware verification instructions |
| `docs/screenshots/voice-*.png` | Seven local Chromium captures |
