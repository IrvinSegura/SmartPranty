import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionErrorCode, ExpoSpeechRecognitionModule as SpeechModule } from 'expo-speech-recognition';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Dictation with the phone's own speech recognizer (on-device when the Spanish model is there).
 * Expo Go does not ship this native module, so there it reports `supported: false` and the screen
 * falls back to the keyboard's microphone.
 */

const LANG = 'es-MX';

// Words the generic recognizer tends to miss in a Mexican grocery list.
const CONTEXT_HINTS = [
  'jitomate',
  'tomate verde',
  'pechuga',
  'bistec',
  'cartón de huevos',
  'bolillo',
  'tortillas',
  'crema',
  'queso Oaxaca',
  'queso panela',
  'chile serrano',
  'chile poblano',
  'nopales',
  'calabacitas',
  'elote',
  'aguacate',
  'cilantro',
  'epazote',
];

function loadSpeechModule(): typeof SpeechModule | null {
  // The package throws at import when the native side is missing (Expo Go), so check before requiring it.
  if (Platform.OS !== 'web' && !requireOptionalNativeModule('ExpoSpeechRecognition')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('expo-speech-recognition') as typeof import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
  } catch {
    return null;
  }
}

const speech = loadSpeechModule();

function isAvailable(): boolean {
  try {
    return !!speech?.isRecognitionAvailable();
  } catch {
    return false;
  }
}

/** iOS applies on-device mode only when the Spanish recognizer supports it; Android needs the offline model installed. */
async function canRecognizeOnDevice(): Promise<boolean> {
  if (!speech || Platform.OS === 'web') return false;
  if (Platform.OS === 'ios') return true;
  try {
    if (!speech.supportsOnDeviceRecognition()) return false;
    const { installedLocales } = await speech.getSupportedLocales({});
    return installedLocales.some((locale) => locale.replace('_', '-').toLowerCase() === LANG.toLowerCase());
  } catch {
    return false;
  }
}

const UNAVAILABLE_MESSAGE =
  Platform.OS === 'ios'
    ? 'El dictado no está disponible. Activa Siri y Dictado en Ajustes, o escribe tu compra.'
    : 'El reconocimiento de voz no está disponible en este teléfono. Escribe tu compra o usa el micrófono del teclado.';
const PERMISSION_MESSAGE = 'Necesitamos acceso al micrófono para dictar. Puedes activarlo en los ajustes del teléfono.';
const NO_SPEECH_MESSAGE = 'No te escuchamos. Acerca el teléfono y vuelve a intentarlo.';

function describeError(code: ExpoSpeechRecognitionErrorCode, heardSomething: boolean): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'no-speech':
    case 'speech-timeout':
      // In continuous mode a long pause ends the session; that is not a failure if we already have text.
      return heardSomething ? null : NO_SPEECH_MESSAGE;
    case 'not-allowed':
      return PERMISSION_MESSAGE;
    case 'service-not-allowed':
    case 'language-not-supported':
      return UNAVAILABLE_MESSAGE;
    case 'network':
      return 'Sin conexión para reconocer la voz. Revisa tu internet o escribe tu compra.';
    default:
      return 'No se pudo usar el micrófono. Intenta de nuevo.';
  }
}

type Status = 'idle' | 'starting' | 'listening';

export type Dictation = {
  /** False in Expo Go, on browsers without the Web Speech API, or when the phone has no recognizer. */
  supported: boolean;
  /** True from the tap until the recognizer has ended. */
  active: boolean;
  /** True once the microphone is open: the moment to start talking. */
  listening: boolean;
  /** Words heard so far that are not final yet. */
  interim: string;
  start: () => Promise<void>;
  /** Stops listening and keeps what was heard (a last final result may still arrive). */
  stop: () => void;
  /** Stops listening and drops anything not final yet. */
  cancel: () => void;
};

/**
 * `onFinal` receives each finished phrase (Android splits a long dictation into several);
 * `onError` receives a message ready to show.
 */
export function useDictation({ onFinal, onError }: { onFinal: (text: string) => void; onError: (message: string) => void }): Dictation {
  const [supported] = useState(isAvailable);
  const [status, setStatus] = useState<Status>('idle');
  const [interim, setInterim] = useState('');
  const session = useRef({ active: false, onDevice: false, retryOnNetwork: false, heard: false });
  // Bumped by cancel and unmount so a start still waiting on the permission prompt does not open the mic.
  const generation = useRef(0);

  const begin = (onDevice: boolean) => {
    session.current = { active: true, onDevice, retryOnNetwork: false, heard: session.current.heard };
    speech?.start({
      lang: LANG,
      interimResults: true,
      continuous: true,
      requiresOnDeviceRecognition: onDevice,
      addsPunctuation: true,
      contextualStrings: CONTEXT_HINTS,
      iosTaskHint: 'dictation',
    });
  };

  const handleResult = useEffectEvent((isFinal: boolean, transcript: string) => {
    const text = transcript.trim();
    if (text) session.current.heard = true;
    if (isFinal) {
      setInterim('');
      if (text) onFinal(text);
    } else {
      setInterim(text);
    }
  });

  const handleError = useEffectEvent((code: ExpoSpeechRecognitionErrorCode) => {
    if (code === 'language-not-supported' && session.current.onDevice) {
      // The offline model was refused after all; try once more with the network recognizer.
      session.current.retryOnNetwork = true;
      return;
    }
    const message = describeError(code, session.current.heard);
    if (message) onError(message);
  });

  const handleEnd = useEffectEvent(() => {
    if (session.current.retryOnNetwork) {
      begin(false);
      return;
    }
    session.current.active = false;
    setInterim('');
    setStatus('idle');
  });

  useEffect(() => {
    if (!speech) return;
    const subscriptions = [
      speech.addListener('start', () => setStatus('listening')),
      speech.addListener('result', (event) => handleResult(event.isFinal, event.results[0]?.transcript ?? '')),
      speech.addListener('nomatch', () => handleError('no-speech')),
      speech.addListener('error', (event) => handleError(event.error)),
      speech.addListener('end', () => handleEnd()),
    ];
    return () => {
      generation.current += 1;
      subscriptions.forEach((s) => s.remove());
      if (session.current.active) speech.abort();
    };
  }, []);

  const start = async () => {
    if (!speech || status !== 'idle') return;
    if (!isAvailable()) {
      onError(UNAVAILABLE_MESSAGE);
      return;
    }
    const ticket = ++generation.current;
    setStatus('starting');
    try {
      const permission = await speech.requestPermissionsAsync();
      if (ticket !== generation.current) return;
      if (!permission.granted) {
        setStatus('idle');
        onError(PERMISSION_MESSAGE);
        return;
      }
      const onDevice = await canRecognizeOnDevice();
      if (ticket !== generation.current) return;
      session.current.heard = false;
      begin(onDevice);
    } catch {
      session.current.active = false;
      setStatus('idle');
      onError('No se pudo usar el micrófono. Intenta de nuevo.');
    }
  };

  const stop = useCallback(() => {
    if (session.current.active) speech?.stop();
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    if (!session.current.active) {
      setStatus('idle');
      return;
    }
    session.current.retryOnNetwork = false;
    setInterim('');
    speech?.abort();
  }, []);

  return { supported, active: status !== 'idle', listening: status === 'listening', interim, start, stop, cancel };
}
