import React, { useState, useRef, useEffect } from "react";
import {
  Volume2,
  VolumeX,
  Play,
  Pause,
  Upload,
  Download,
  Sliders,
  Sparkles,
  Video,
  Music,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Zap,
  Repeat,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

// Types
type ColorMode = "cristalino" | "color" | "hot";

export default function App() {
  // --- States ---
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isDecoding, setIsDecoding] = useState<boolean>(false);
  const [decodingStatus, setDecodingStatus] = useState<string>("");

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLoop, setIsLoop] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(1.0);

  // DSP States
  const [gainDb, setGainDb] = useState<number>(0); // 0 to 24 dB
  const [ceilingDb, setCeilingDb] = useState<number>(-0.1); // -6 to -0.1 dB
  const [colorMode, setColorMode] = useState<ColorMode>("cristalino");

  // App States
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<string>("");
  const [exportProgressPct, setExportProgressPct] = useState<number>(0);
  const [showFallbackModal, setShowFallbackModal] = useState<boolean>(false);
  const [fallbackWavBlob, setFallbackWavBlob] = useState<Blob | null>(null);

  // --- Refs for Audio Graph ---
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const inputGainNodeRef = useRef<GainNode | null>(null);
  const colorationNodeRef = useRef<WaveShaperNode | null>(null);
  const limiterNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const safetyClipperNodeRef = useRef<WaveShaperNode | null>(null);
  const outGainNodeRef = useRef<GainNode | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);

  // HTML Element Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Refs for VU Meter DOM elements (Direct updates for 60fps performance without React re-renders)
  const inputBarRef = useRef<HTMLDivElement | null>(null);
  const inputValRef = useRef<HTMLSpanElement | null>(null);
  const outputBarRef = useRef<HTMLDivElement | null>(null);
  const outputValRef = useRef<HTMLSpanElement | null>(null);
  const grBarRef = useRef<HTMLDivElement | null>(null);
  const grValRef = useRef<HTMLSpanElement | null>(null);

  // Animation Frame Loop Refs
  const frameIdRef = useRef<number | null>(null);
  const isPlayingRef = useRef<boolean>(false);

  // --- Keep playing ref in sync for loop ---
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // --- Real-time Level VU Meter loop ---
  useEffect(() => {
    const loop = () => {
      if (!inputAnalyserRef.current || !outputAnalyserRef.current) {
        frameIdRef.current = requestAnimationFrame(loop);
        return;
      }

      // Check audio context suspension state (mobile browsers)
      if (audioCtxRef.current) {
        if (audioCtxRef.current.state === "suspended" && audioUnlocked) {
          setAudioUnlocked(false);
        } else if (audioCtxRef.current.state === "running" && !audioUnlocked) {
          setAudioUnlocked(true);
        }
      }

      // Calculate peak values only if audio is playing
      let inputDb = -60;
      let outputDb = -60;
      let gr = 0;

      if (isPlayingRef.current) {
        // Input peak calculation
        const inputArr = new Float32Array(inputAnalyserRef.current.fftSize);
        inputAnalyserRef.current.getFloatTimeDomainData(inputArr);
        let inputPeak = 0;
        for (let i = 0; i < inputArr.length; i++) {
          const val = Math.abs(inputArr[i]);
          if (val > inputPeak) inputPeak = val;
        }
        inputDb = 20 * Math.log10(inputPeak);
        if (inputDb < -60 || isNaN(inputDb)) inputDb = -60;

        // Output peak calculation
        const outputArr = new Float32Array(outputAnalyserRef.current.fftSize);
        outputAnalyserRef.current.getFloatTimeDomainData(outputArr);
        let outputPeak = 0;
        for (let i = 0; i < outputArr.length; i++) {
          const val = Math.abs(outputArr[i]);
          if (val > outputPeak) outputPeak = val;
        }
        outputDb = 20 * Math.log10(outputPeak);
        if (outputDb < -60 || isNaN(outputDb)) outputDb = -60;

        // Limiter Gain Reduction calculation
        if (limiterNodeRef.current) {
          const red = limiterNodeRef.current.reduction;
          // Handles difference in browsers (some return float, others return AudioParam)
          const redValue = typeof red === "number" ? red : (red as any)?.value || 0;
          gr = Math.abs(redValue);
        }

        // Enhanced real-time calculation fallback if native AudioNode reduction is buggy or silent
        if (inputDb > -59) {
          const boostedInputDb = inputDb + gainDb;
          const theoreticalGr = Math.max(0, boostedInputDb - ceilingDb);
          gr = Math.max(gr, theoreticalGr);
        }
      }

      // 1. Update Input VU Meter
      if (inputBarRef.current) {
        const pct = Math.max(0, Math.min(100, ((inputDb + 60) / 60) * 100));
        inputBarRef.current.style.width = `${pct}%`;
      }
      if (inputValRef.current) {
        inputValRef.current.innerText = inputDb <= -59.5 ? "-∞ dB" : `${inputDb.toFixed(1)} dB`;
      }

      // 2. Update Output VU Meter
      if (outputBarRef.current) {
        const pct = Math.max(0, Math.min(100, ((outputDb + 60) / 60) * 100));
        outputBarRef.current.style.width = `${pct}%`;
      }
      if (outputValRef.current) {
        outputValRef.current.innerText = outputDb <= -59.5 ? "-∞ dB" : `${outputDb.toFixed(1)} dB`;
      }

      // 3. Update Gain Reduction (GR) VU Meter
      if (grBarRef.current) {
        // Map 0 to 15 dB reduction range to 0% to 100% width
        const pct = Math.max(0, Math.min(100, (gr / 15) * 100));
        grBarRef.current.style.width = `${pct}%`;

        // Interactive dynamic coloration based on severity
        if (gr > 7) {
          grBarRef.current.style.backgroundColor = "#ef4444"; // Aggressive red
        } else if (gr > 3) {
          grBarRef.current.style.backgroundColor = "#f97316"; // Moderate orange
        } else {
          grBarRef.current.style.backgroundColor = "#eab308"; // Mild yellow
        }
      }
      if (grValRef.current) {
        grValRef.current.innerText = gr <= 0.05 ? "0.0 dB" : `-${gr.toFixed(1)} dB`;
      }

      frameIdRef.current = requestAnimationFrame(loop);
    };

    frameIdRef.current = requestAnimationFrame(loop);
    return () => {
      if (frameIdRef.current) cancelAnimationFrame(frameIdRef.current);
    };
  }, [audioUnlocked]);

  // --- Automatically apply and update DSP chain values on settings change ---
  useEffect(() => {
    updateDspValues();
  }, [gainDb, ceilingDb, colorMode]);

  // --- Ensure audio context resumes on UI action (anti-suspend security) ---
  const resumeAudioContext = async () => {
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume();
      setAudioUnlocked(true);
    }
  };

  // --- Initialize Audio Context and Nodes ---
  const initAudioGraph = (videoEl: HTMLVideoElement) => {
    if (sourceNodeRef.current) return; // Guard against multiple attachments

    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    const audioCtx = new AudioContextClass();
    audioCtxRef.current = audioCtx;

    // Create Nodes
    const source = audioCtx.createMediaElementSource(videoEl);
    sourceNodeRef.current = source;

    const inputGain = audioCtx.createGain();
    inputGainNodeRef.current = inputGain;

    const coloration = audioCtx.createWaveShaper();
    colorationNodeRef.current = coloration;

    const limiter = audioCtx.createDynamicsCompressor();
    limiterNodeRef.current = limiter;

    const safetyClipper = audioCtx.createWaveShaper();
    safetyClipperNodeRef.current = safetyClipper;

    const outGain = audioCtx.createGain();
    outGainNodeRef.current = outGain;

    const inputAnalyser = audioCtx.createAnalyser();
    inputAnalyser.fftSize = 1024;
    inputAnalyserRef.current = inputAnalyser;

    const outputAnalyser = audioCtx.createAnalyser();
    outputAnalyser.fftSize = 1024;
    outputAnalyserRef.current = outputAnalyser;

    // Connect DSP Signal Flow
    // Video Source -> Input Analyser -> Input Gain (Boost) -> Coloration (Waveshaper) -> Limiter (Compressor) -> Safety Clipper -> Output Gain -> Output Analyser -> Physical Speakers
    source.connect(inputAnalyser);
    inputAnalyser.connect(inputGain);
    inputGain.connect(coloration);
    coloration.connect(limiter);
    limiter.connect(safetyClipper);
    safetyClipper.connect(outGain);
    outGain.connect(outputAnalyser);
    outGain.connect(audioCtx.destination);

    // Apply active values
    updateDspValues();
  };

  // --- Helper DSP Curve Generators ---

  // Warm coloration: hyper-analog hyperbolic tangent tube curve
  const makeWarmCurve = () => {
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = Math.tanh(x * 1.5) / Math.tanh(1.5);
    }
    return curve;
  };

  // Hot coloration: heavy tape-saturation/diode-clipper style
  const makeHotCurve = () => {
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      const drive = 3.5;
      curve[i] = Math.sign(x) * (1 - Math.exp(-Math.abs(x * drive))) / (1 - Math.exp(-drive));
    }
    return curve;
  };

  // True physical ceiling safety brickwall clipper
  const makeSafetyClipperCurve = (ceiling: number) => {
    const limit = Math.pow(10, ceiling / 20); // Converts dB value directly to absolute linear amplitude
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = Math.max(-limit, Math.min(limit, x));
    }
    return curve;
  };

  // --- Apply DSP states directly to Audio API Graph ---
  const updateDspValues = () => {
    if (!audioCtxRef.current) return;

    const gainLinear = Math.pow(10, gainDb / 20);

    // 1. Input Gain (dB to multiplier conversion)
    if (inputGainNodeRef.current) {
      inputGainNodeRef.current.gain.setTargetAtTime(gainLinear, audioCtxRef.current.currentTime, 0.005);
    }

    // 2. Coloration Waveshaper
    if (colorationNodeRef.current) {
      if (colorMode === "cristalino") {
        colorationNodeRef.current.curve = null; // Linear bypass
      } else if (colorMode === "color") {
        colorationNodeRef.current.curve = makeWarmCurve();
      } else if (colorMode === "hot") {
        colorationNodeRef.current.curve = makeHotCurve();
      }
    }

    // 3. Compressor Limiter Threshold (set to clamp perfectly below ceiling for soft-limiting before hard clip)
    if (limiterNodeRef.current) {
      const thresholdDb = ceilingDb - 1.5; // Starts compression 1.5 dB before absolute ceiling to soften transients
      limiterNodeRef.current.threshold.setTargetAtTime(thresholdDb, audioCtxRef.current.currentTime, 0.005);
      limiterNodeRef.current.knee.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.005); // Hard knee
      limiterNodeRef.current.ratio.setTargetAtTime(20, audioCtxRef.current.currentTime, 0.005); // Infinite ratio
      limiterNodeRef.current.attack.setTargetAtTime(0.001, audioCtxRef.current.currentTime, 0.005); // 1ms attack
      limiterNodeRef.current.release.setTargetAtTime(0.06, audioCtxRef.current.currentTime, 0.005); // 60ms release
    }

    // 4. Safety Clipper (Absolute physical limit)
    if (safetyClipperNodeRef.current) {
      safetyClipperNodeRef.current.curve = makeSafetyClipperCurve(ceilingDb);
    }

    // 5. Volume Master Fader sync
    if (outGainNodeRef.current) {
      // Keeps master output volume linked to the video player fader
      const currentVol = isMuted ? 0 : volume;
      outGainNodeRef.current.gain.setTargetAtTime(currentVol, audioCtxRef.current.currentTime, 0.01);
    }
  };

  // --- File Upload & Decode Pipeline ---
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset previous states
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setAudioBuffer(null);
    setPeaks([]);
    setIsPlaying(false);
    setCurrentTime(0);

    const fileUrl = URL.createObjectURL(file);
    setVideoFile(file);
    setVideoUrl(fileUrl);
    setIsDecoding(true);
    setDecodingStatus("Extrayendo pista de audio...");

    try {
      // 1. Read file as array buffer client-side
      const arrayBuffer = await file.arrayBuffer();
      
      // 2. Decode the raw audio track using browser's hardware-accelerated decodeAudioData
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const tempCtx = new AudioContextClass();
      
      setDecodingStatus("Analizando picos de onda (DSP)...");
      const decodedBuffer = await tempCtx.decodeAudioData(arrayBuffer);
      
      setAudioBuffer(decodedBuffer);
      
      // 3. Extract 120 points for high-fidelity visual layout rendering
      const extractedPeaks = extractPeaks(decodedBuffer, 120);
      setPeaks(extractedPeaks);
      
      tempCtx.close();
    } catch (err) {
      console.error("Decode error", err);
      alert(
        "No se pudo extraer el audio de este archivo de video. Asegúrate de que sea un archivo de video válido con una pista de audio codificada."
      );
      setVideoFile(null);
      setVideoUrl(null);
    } finally {
      setIsDecoding(false);
    }
  };

  // Extract wave height peaks representing amplitude
  const extractPeaks = (buffer: AudioBuffer, numPeaks: number): number[] => {
    const channelData = buffer.getChannelData(0); // Represent the audio structure through the primary channel
    const step = Math.floor(channelData.length / numPeaks);
    const peaksArray = [];

    for (let i = 0; i < numPeaks; i++) {
      const start = i * step;
      let max = 0;
      for (let j = 0; j < step; j++) {
        const val = Math.abs(channelData[start + j]);
        if (val > max) max = val;
      }
      peaksArray.push(max);
    }
    return peaksArray;
  };

  // --- Interactive Timeline Seek ---
  const handleTimelineContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!videoRef.current || !duration) return;
    resumeAudioContext();
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, clickX / rect.width));
    const newTime = ratio * duration;
    videoRef.current.currentTime = newTime;
    setCurrentTime(newTime);
  };

  // --- Playback Handlers ---
  const togglePlay = () => {
    if (!videoRef.current) return;
    resumeAudioContext();
    if (isPlaying) {
      videoRef.current.pause();
    } else {
      videoRef.current.play().catch((e) => console.log("Play failed", e));
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      setDuration(videoRef.current.duration);
    }
  };

  const handleMuteToggle = () => {
    if (!videoRef.current) return;
    resumeAudioContext();
    const newMute = !isMuted;
    setIsMuted(newMute);
    // Apply immediate master output fader update
    if (outGainNodeRef.current && audioCtxRef.current) {
      const currentVol = newMute ? 0 : volume;
      outGainNodeRef.current.gain.setTargetAtTime(currentVol, audioCtxRef.current.currentTime, 0.005);
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVol = parseFloat(e.target.value);
    setVolume(newVol);
    setIsMuted(newVol === 0);
    resumeAudioContext();
    // Apply immediate master output fader update
    if (outGainNodeRef.current && audioCtxRef.current) {
      outGainNodeRef.current.gain.setTargetAtTime(newVol, audioCtxRef.current.currentTime, 0.005);
    }
  };

  const cancelExport = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsExporting(false);
    setExportProgressPct(0);
  };

  // --- Audio Export/Muxing Pipeline (Offline Render + Server Mux) ---
  const exportProcessedVideo = async () => {
    if (!videoFile || !audioBuffer) return;

    await resumeAudioContext();
    setIsExporting(true);
    setExportProgressPct(15);
    setExportProgress("Procesando audio...");

    // Set up AbortController
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let localWavBlob: Blob | null = null;

    try {
      const duration = audioBuffer.duration;
      const sampleRate = audioBuffer.sampleRate;
      const numberOfChannels = audioBuffer.numberOfChannels;
      const length = audioBuffer.length;

      // 1. Create client-side OfflineAudioContext for hyper-fast audio rendering
      const OfflineAudioCtxClass = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
      const offlineCtx = new OfflineAudioCtxClass(numberOfChannels, length, sampleRate);

      // 2. Re-create the DSP chain inside the offline renderer context
      const bufferSource = offlineCtx.createBufferSource();
      bufferSource.buffer = audioBuffer;

      const offlineInputGain = offlineCtx.createGain();
      const gainLinear = Math.pow(10, gainDb / 20);
      offlineInputGain.gain.setValueAtTime(gainLinear, 0);

      const offlineColoration = offlineCtx.createWaveShaper();
      if (colorMode === "cristalino") {
        offlineColoration.curve = null;
      } else if (colorMode === "color") {
        // Generate isolated local curves for off-thread render safety
        const n_samples = 44100;
        const curve = new Float32Array(n_samples);
        for (let i = 0; i < n_samples; ++i) {
          const x = (i * 2) / n_samples - 1;
          curve[i] = Math.tanh(x * 1.5) / Math.tanh(1.5);
        }
        offlineColoration.curve = curve;
      } else if (colorMode === "hot") {
        const n_samples = 44100;
        const curve = new Float32Array(n_samples);
        for (let i = 0; i < n_samples; ++i) {
          const x = (i * 2) / n_samples - 1;
          const drive = 3.5;
          curve[i] = Math.sign(x) * (1 - Math.exp(-Math.abs(x * drive))) / (1 - Math.exp(-drive));
        }
        offlineColoration.curve = curve;
      }

      const offlineLimiter = offlineCtx.createDynamicsCompressor();
      const thresholdDb = ceilingDb - 1.5;
      offlineLimiter.threshold.setValueAtTime(thresholdDb, 0);
      offlineLimiter.knee.setValueAtTime(0, 0);
      offlineLimiter.ratio.setValueAtTime(20, 0);
      offlineLimiter.attack.setValueAtTime(0.001, 0);
      offlineLimiter.release.setValueAtTime(0.06, 0);

      const offlineSafetyClipper = offlineCtx.createWaveShaper();
      // Generate isolated safety clipper curve
      const limit = Math.pow(10, ceilingDb / 20);
      const safetyCurve = new Float32Array(44100);
      for (let i = 0; i < 44100; ++i) {
        const x = (i * 2) / 44100 - 1;
        safetyCurve[i] = Math.max(-limit, Math.min(limit, x));
      }
      offlineSafetyClipper.curve = safetyCurve;

      // Connect Offline Graph
      bufferSource.connect(offlineInputGain);
      offlineInputGain.connect(offlineColoration);
      offlineColoration.connect(offlineLimiter);
      offlineLimiter.connect(offlineSafetyClipper);
      offlineSafetyClipper.connect(offlineCtx.destination);

      // Start render
      bufferSource.start(0);
      const renderedBuffer = await offlineCtx.startRendering();

      // Check if cancelled
      if (controller.signal.aborted) return;

      setExportProgressPct(45);
      setExportProgress("Codificando audio...");

      // 3. Convert render buffer to lossless 16-bit PCM Stereo WAV Blob
      const wavBlob = bufferToWav(renderedBuffer);
      localWavBlob = wavBlob;

      // Check if cancelled
      if (controller.signal.aborted) return;

      setExportProgressPct(75);
      setExportProgress("Fusionando audio y video...");

      // 4. Create upload payload containing original video and lossless audio WAV
      const formData = new FormData();
      formData.append("video", videoFile);
      formData.append("audio", wavBlob, "audio_procesado.wav");

      // 5. Send to server for demux/remux with AbortSignal
      // Dynamically support external Render.com backend endpoint when hosted statically (e.g., Netlify)
      const apiBaseUrl = (import.meta as any).env?.VITE_API_URL || "";
      const endpoint = apiBaseUrl ? `${apiBaseUrl.replace(/\/$/, "")}/api/export` : "/api/export";

      // Verify backend is awake (Render free-tier cold start handler)
      const healthEndpoint = apiBaseUrl ? `${apiBaseUrl.replace(/\/$/, "")}/api/health` : "/api/health";
      let isServerReady = false;
      
      try {
        const quickCheck = await fetch(healthEndpoint, { method: "GET", signal: controller.signal });
        if (quickCheck.ok) isServerReady = true;
      } catch (e) {
        isServerReady = false;
      }

      if (!isServerReady && !controller.signal.aborted) {
        setExportProgress("Conectando con Render (despertando servidor)...");
        const maxAttempts = 30; // Up to 90 seconds for Render free tier cold-starts
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (controller.signal.aborted) break;
          try {
            const check = await fetch(healthEndpoint, { method: "GET", signal: controller.signal });
            if (check.ok) {
              isServerReady = true;
              break;
            }
          } catch (e) {
            // Server still waking up
          }
          const elapsedSec = attempt * 3;
          setExportProgress(`Despertando servidor en Render... (${elapsedSec}s / máx 90s)`);
          await new Promise((r) => setTimeout(r, 3000));
        }

        if (!isServerReady && !controller.signal.aborted) {
          throw new Error("El servidor en Render tardó más de 90 segundos en despertar. Como ya recibió la señal de encendido, por favor intenta la exportación de nuevo en unos momentos.");
        }
      }

      if (controller.signal.aborted) return;

      setExportProgress("Fusionando audio y video en el servidor...");

      const response = await fetch(endpoint, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || "Fallo en la comunicación con el servidor FFmpeg.");
      }

      // Check if cancelled
      if (controller.signal.aborted) return;

      setExportProgressPct(100);
      setExportProgress("Descargando...");

      // 6. Download the resulting video from response stream
      const resultBlob = await response.blob();
      const downloadLink = document.createElement("a");
      downloadLink.href = URL.createObjectURL(resultBlob);
      downloadLink.download = `limitado-${videoFile.name}`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);

      setTimeout(() => {
        setIsExporting(false);
        setExportProgressPct(0);
      }, 1000);
    } catch (err: any) {
      if (err.name === "AbortError") {
        console.log("Export execution cancelled by user.");
        return;
      }
      console.error("Export/Muxing failed, launching fallback audio rescue:", err);

      if (localWavBlob) {
        try {
          // Store blob for download in modal
          setFallbackWavBlob(localWavBlob);

          // Trigger automatic download of the masterized WAV
          const audioDownloadLink = document.createElement("a");
          audioDownloadLink.href = URL.createObjectURL(localWavBlob);
          const baseName = videoFile.name.substring(0, videoFile.name.lastIndexOf('.')) || videoFile.name;
          audioDownloadLink.download = `masterizado-${baseName}.wav`;
          document.body.appendChild(audioDownloadLink);
          audioDownloadLink.click();
          document.body.removeChild(audioDownloadLink);

          // Open the descriptive modal
          setShowFallbackModal(true);
        } catch (fallbackErr) {
          console.error("Failed to execute fallback audio download", fallbackErr);
          alert(`Error al realizar la exportación: ${err.message || err}`);
        }
      } else {
        alert(`Error al realizar la exportación: ${err.message || err}`);
      }
      setIsExporting(false);
    }
  };

  // --- Lossless WAV Encoder Helper Functions ---
  const bufferToWav = (buffer: AudioBuffer): Blob => {
    const numOfChan = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = 1; // 16-bit PCM
    const bitDepth = 16;

    let result;
    if (numOfChan === 2) {
      result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
    } else {
      result = buffer.getChannelData(0);
    }

    const bufferArr = new ArrayBuffer(44 + result.length * 2);
    const view = new DataView(bufferArr);

    const writeString = (view: DataView, offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
      }
    };

    /* RIFF identifier */
    writeString(view, 0, "RIFF");
    /* file length */
    view.setUint32(4, 36 + result.length * 2, true);
    /* RIFF type */
    writeString(view, 8, "WAVE");
    /* format chunk identifier */
    writeString(view, 12, "fmt ");
    /* format chunk length */
    view.setUint32(16, 16, true);
    /* sample format (raw) */
    view.setUint16(20, format, true);
    /* channel count */
    view.setUint16(22, numOfChan, true);
    /* sample rate */
    view.setUint32(24, sampleRate, true);
    /* byte rate (sample rate * block align) */
    view.setUint32(28, sampleRate * numOfChan * (bitDepth / 8), true);
    /* block align (channel count * bytes per sample) */
    view.setUint16(32, numOfChan * (bitDepth / 8), true);
    /* bits per sample */
    view.setUint16(34, bitDepth, true);
    /* data chunk identifier */
    writeString(view, 36, "data");
    /* data chunk length */
    view.setUint32(40, result.length * 2, true);

    // Float 32 to 16-bit PCM scale
    let offset = 44;
    for (let i = 0; i < result.length; i++, offset += 2) {
      let s = Math.max(-1, Math.min(1, result[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

    return new Blob([view], { type: "audio/wav" });
  };

  const interleave = (inputL: Float32Array, inputR: Float32Array) => {
    const length = inputL.length + inputR.length;
    const result = new Float32Array(length);
    let index = 0;
    let inputIndex = 0;

    while (index < length) {
      result[index++] = inputL[inputIndex];
      result[index++] = inputR[inputIndex];
      inputIndex++;
    }
    return result;
  };

  // Format second display string
  const formatTime = (secs: number) => {
    if (isNaN(secs)) return "00:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 font-sans selection:bg-lime-500 selection:text-black flex flex-col items-center justify-center p-4 md:p-6 pb-12">
      {/* Decorative ambient lighting elements */}
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-lime-500/5 blur-[120px] rounded-full pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-cyan-500/5 blur-[120px] rounded-full pointer-events-none" />

      <div className="w-full max-w-5xl flex flex-col gap-6 z-10">
        {/* --- Header Section --- */}
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800/60 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded bg-lime-500/10 border border-lime-500/20 text-lime-400">
                <Sliders className="w-4 h-4" />
              </span>
              <h1 className="font-display font-bold text-xl sm:text-2xl tracking-tight text-white">
                LIMITADOR DE VIDEOS
              </h1>
            </div>
            <p className="text-xs text-slate-400 mt-1 font-mono">
              PREVISUALIZACIÓN Y AJUSTES EN TIEMPO REAL
            </p>
          </div>

          {videoFile && (
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 text-[10px] tracking-wider rounded border border-lime-500/20 bg-lime-500/5 text-lime-400 font-mono font-bold uppercase animate-pulse flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-lime-400" />
                DSP Activo
              </span>
              <button
                id="reset-btn"
                onClick={() => {
                  setGainDb(0);
                  setCeilingDb(-0.1);
                  setColorMode("cristalino");
                }}
                className="px-2.5 py-1 text-[10px] font-mono tracking-wider text-slate-400 hover:text-white bg-slate-800/60 hover:bg-slate-800 rounded border border-slate-700/60 transition-colors flex items-center gap-1"
                title="Restablecer parámetros DSP"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
          )}
        </header>

        {/* --- Main Workflow Canvas --- */}
        <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Column 1: Video Player Stage (7/12 Cols) */}
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3 }}
            className="col-span-12 lg:col-span-7 flex flex-col gap-4"
          >
            {/* Video Screen Panel */}
            <div className="relative aspect-video rounded-2xl bg-black border border-slate-800 overflow-hidden shadow-2xl flex items-center justify-center">
              {isDecoding ? (
                <div className="flex flex-col items-center gap-4 p-6 text-center">
                  <div className="relative flex items-center justify-center">
                    <div className="w-12 h-12 rounded-full border-t-2 border-r-2 border-lime-400 animate-spin" />
                    <Zap className="w-5 h-5 text-lime-400 absolute" />
                  </div>
                  <div>
                    <p className="font-display font-medium text-white text-base">
                      Cargando video...
                    </p>
                    <p className="text-xs text-slate-400 font-mono mt-1">
                      {decodingStatus}
                    </p>
                  </div>
                </div>
              ) : videoUrl ? (
                <>
                  <video
                    ref={(el) => {
                      videoRef.current = el;
                      if (el) {
                        // Instantly attach the video element audio to the Web Audio Context graph
                        el.onplay = () => {
                          initAudioGraph(el);
                          setIsPlaying(true);
                        };
                        el.onpause = () => setIsPlaying(false);
                        el.onended = () => setIsPlaying(false);
                      }
                    }}
                    src={videoUrl}
                    onTimeUpdate={handleTimeUpdate}
                    onLoadedMetadata={handleLoadedMetadata}
                    playsInline
                    muted={false}
                    loop={isLoop}
                    disablePictureInPicture={true}
                    controlsList="nodownload nofullscreen noremoteplayback"
                    className="w-full h-full object-contain animate-fade-in"
                    onClick={togglePlay}
                  />

                  {/* Play/Pause center overlay (on hover / pause) */}
                  <AnimatePresence>
                    {!isPlaying && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={togglePlay}
                        className="absolute inset-0 bg-black/40 flex items-center justify-center cursor-pointer hover:bg-black/50 transition-colors"
                      >
                        <span className="p-4 rounded-full bg-lime-400 text-black shadow-lg shadow-lime-400/20 hover:scale-105 active:scale-95 transition-transform">
                          <Play className="w-6 h-6 fill-black" />
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              ) : (
                /* Minimal Dropzone right inside the video container */
                <div
                  id="dropzone"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer.files?.[0]) {
                      handleFileChange({ target: { files: e.dataTransfer.files } } as any);
                    }
                  }}
                  className="w-full h-full cursor-pointer hover:bg-slate-900/30 transition-all flex flex-col items-center justify-center p-6 text-center group relative overflow-hidden"
                >
                  <div className="absolute inset-0 bg-gradient-to-b from-lime-500/[0.01] to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

                  <div className="flex flex-col items-center max-w-sm">
                    <div className="w-12 h-12 rounded-full bg-slate-800/60 border border-slate-700/50 flex items-center justify-center text-slate-300 group-hover:text-lime-400 group-hover:border-lime-500/20 group-hover:bg-lime-500/5 transition-all mb-3 animate-pulse">
                      <Upload className="w-5 h-5" />
                    </div>
                    <h2 className="font-display font-medium text-white text-sm sm:text-base">
                      Cargar Video
                    </h2>
                    <p className="text-xs text-slate-400 mt-1 leading-normal max-w-xs">
                      Arrastra un archivo de video aquí o haz clic para seleccionarlo
                    </p>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </div>
              )}
            </div>

                  {/* Player Timeline Bar & Seek Controls */}
                  <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-4 flex flex-col gap-3">
                    {/* Audio Waveform Interactive Scrubber */}
                    {peaks.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        {/* Interactive Wave Bar Display */}
                        <div
                          onClick={handleTimelineContainerClick}
                          className="h-14 w-full bg-slate-950/80 rounded-xl border border-slate-800/60 p-2 flex items-end gap-[2px] cursor-pointer touch-none select-none relative group"
                        >
                          {peaks.map((peak, idx) => {
                            const ratio = idx / peaks.length;
                            const isPlayed = currentTime / duration > ratio;
                            const heightPct = Math.max(5, Math.floor(peak * 100));

                            return (
                              <div
                                key={idx}
                                style={{ height: `${heightPct}%` }}
                                className={`flex-1 rounded-sm transition-all duration-75 ${
                                  isPlayed
                                    ? "bg-lime-400/80 shadow-[0_0_2px_rgba(163,230,53,0.2)]"
                                    : "bg-slate-800/70 group-hover:bg-slate-700/70"
                                }`}
                              />
                            );
                          })}

                          {/* Subtle vertical playhead line */}
                          <div
                            style={{ left: `${duration ? (currentTime / duration) * 100 : 0}%` }}
                            className="absolute top-0 bottom-0 w-[2px] bg-lime-400 pointer-events-none shadow-[0_0_8px_rgba(163,230,53,0.8)] transition-all duration-75"
                          />
                        </div>
                      </div>
                    )}

                    {/* Simplified Timeline Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      {/* Left: Play/Pause & Loop Toggle */}
                      <div className="flex items-center gap-2">
                        <button
                          id="play-pause-btn"
                          onClick={togglePlay}
                          className="p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white hover:text-lime-400 active:scale-95 transition-all flex items-center justify-center"
                          title={isPlaying ? "Pausa" : "Reproducir"}
                        >
                          {isPlaying ? (
                            <Pause className="w-4 h-4 fill-current" />
                          ) : (
                            <Play className="w-4 h-4 fill-current" />
                          )}
                        </button>

                        <button
                          id="loop-toggle-btn"
                          onClick={() => setIsLoop(!isLoop)}
                          className={`p-2.5 rounded-lg border active:scale-95 transition-all flex items-center justify-center ${
                            isLoop
                              ? "bg-lime-500/10 border-lime-500/20 text-lime-400"
                              : "bg-slate-800/50 border-slate-700/50 text-slate-400 hover:text-white"
                          }`}
                          title="Bucle"
                        >
                          <Repeat className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Center: Simplified Numeric Time Indicator */}
                      <div className="text-xs font-mono text-slate-400 bg-slate-950/60 px-3 py-1.5 rounded-lg border border-slate-800/60 select-none">
                        <span className="text-lime-400 font-semibold">{formatTime(currentTime)}</span>
                        <span className="text-slate-600 px-1.5">/</span>
                        <span>{formatTime(duration)}</span>
                      </div>

                      {/* Right: Master Output Volume (Monitor fader) */}
                      <div className="flex items-center gap-2 max-w-[130px] flex-1">
                        <button
                          id="mute-btn"
                          onClick={handleMuteToggle}
                          className="p-1 rounded text-slate-400 hover:text-white"
                        >
                          {isMuted ? (
                            <VolumeX className="w-3.5 h-3.5 text-red-400" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <input
                          id="volume-slider"
                          type="range"
                          min="0"
                          max="1.5"
                          step="0.01"
                          value={isMuted ? 0 : volume}
                          onChange={handleVolumeChange}
                          className="w-full h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-lime-400"
                        />
                      </div>
                    </div>
                  </div>
                </motion.div>

                {/* Column 2: DSP Parameter & Meter Panel (5/12 Cols) */}
                <motion.div
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3, delay: 0.1 }}
                  className="col-span-12 lg:col-span-5 flex flex-col gap-5"
                >
                  {/* Real-time DB Levels Dashboard (Meters) */}
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 flex flex-col gap-4">
                    <div className="flex items-center gap-1 border-b border-slate-800/80 pb-2.5">
                      <Sliders className="w-3.5 h-3.5 text-lime-400" />
                      <h3 className="font-display font-semibold text-xs tracking-wider text-slate-300 uppercase">
                        MONITOR DE NIVELES EN TIEMPO REAL
                      </h3>
                    </div>

                    <div className="flex flex-col gap-3 font-mono text-[10px]">
                      {/* Input Level (Boosted) Meter */}
                      <div className="flex flex-col gap-1">
                        <div className="flex justify-between text-slate-400">
                          <span>ENTRADA</span>
                          <span ref={inputValRef} className="text-slate-300 font-bold">
                            -∞ dB
                          </span>
                        </div>
                        <div className="h-2 w-full bg-slate-950 rounded overflow-hidden border border-slate-800/50">
                          <div
                            ref={inputBarRef}
                            style={{ width: "0%" }}
                            className="h-full bg-gradient-to-r from-lime-500 to-amber-400 transition-all duration-75 ease-out"
                          />
                        </div>
                      </div>

                      {/* Gain Reduction (GR) Meter */}
                      <div className="flex flex-col gap-1">
                        <div className="flex justify-between text-slate-400">
                          <span>REDUCCIÓN</span>
                          <span ref={grValRef} className="text-amber-400 font-bold">
                            0.0 dB
                          </span>
                        </div>
                        <div className="h-2 w-full bg-slate-950 rounded overflow-hidden border border-slate-800/50 flex justify-end">
                          <div
                            ref={grBarRef}
                            style={{ width: "0%" }}
                            className="h-full bg-amber-400 transition-all duration-75 ease-out"
                          />
                        </div>
                      </div>

                      {/* Output Level Meter */}
                      <div className="flex flex-col gap-1">
                        <div className="flex justify-between text-slate-400">
                          <span>SALIDA</span>
                          <span ref={outputValRef} className="text-cyan-400 font-bold">
                            -∞ dB
                          </span>
                        </div>
                        <div className="h-2 w-full bg-slate-950 rounded overflow-hidden border border-slate-800/50">
                          <div
                            ref={outputBarRef}
                            style={{ width: "0%" }}
                            className="h-full bg-gradient-to-r from-lime-500 to-cyan-400 transition-all duration-75 ease-out"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* DSP Sliders Panel */}
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 flex flex-col gap-5">
                    {/* Gain Parameter */}
                    <div className="flex flex-col gap-2.5">
                      <div className="flex justify-between items-end">
                        <div>
                          <label className="font-display font-semibold text-sm text-white">
                            Input Gain
                          </label>
                        </div>
                        <span className="font-mono text-xs font-bold text-lime-400 px-2 py-1 rounded bg-lime-400/10 border border-lime-400/20">
                          +{gainDb.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        id="gain-boost-slider"
                        type="range"
                        min="0"
                        max="24"
                        step="0.1"
                        value={gainDb}
                        onChange={(e) => {
                          setGainDb(parseFloat(e.target.value));
                          resumeAudioContext();
                        }}
                        className="w-full h-2 bg-slate-950 rounded-lg appearance-none cursor-pointer accent-lime-400 border border-slate-800/80"
                      />
                      <div className="flex justify-between text-[8px] font-mono text-slate-500 px-0.5">
                        <span>0 dB</span>
                        <span>+6 dB</span>
                        <span>+12 dB</span>
                        <span>+18 dB</span>
                        <span>+24 dB</span>
                      </div>
                    </div>

                    {/* Output Ceiling Parameter */}
                    <div className="flex flex-col gap-2.5 border-t border-slate-800/80 pt-4">
                      <div className="flex justify-between items-end">
                        <div>
                          <label className="font-display font-semibold text-sm text-white">
                            Celing
                          </label>
                        </div>
                        <span className="font-mono text-xs font-bold text-cyan-400 px-2 py-1 rounded bg-cyan-400/10 border border-cyan-400/20">
                          {ceilingDb.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        id="ceiling-slider"
                        type="range"
                        min="-6.0"
                        max="-0.1"
                        step="0.1"
                        value={ceilingDb}
                        onChange={(e) => {
                          setCeilingDb(parseFloat(e.target.value));
                          resumeAudioContext();
                        }}
                        className="w-full h-2 bg-slate-950 rounded-lg appearance-none cursor-pointer accent-cyan-400 border border-slate-800/80"
                      />
                      <div className="flex justify-between text-[8px] font-mono text-slate-500 px-0.5">
                        <span>-6.0 dB</span>
                        <span>-4.5 dB</span>
                        <span>-3.0 dB</span>
                        <span>-1.5 dB</span>
                        <span>-0.1 dB</span>
                      </div>
                    </div>

                    {/* Color Modes (Saturation block) */}
                    <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-4">
                      <div className="flex justify-between items-center mb-1">
                        <div>
                          <label className="font-display font-semibold text-sm text-white flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                            Coloreo de Limitador
                          </label>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
                        {/* Cristalino Tab */}
                        <button
                          id="color-cristalino-btn"
                          onClick={() => {
                            setColorMode("cristalino");
                            resumeAudioContext();
                          }}
                          className={`py-2 rounded-lg font-display text-xs font-semibold transition-all ${
                            colorMode === "cristalino"
                              ? "bg-slate-800 text-white shadow-sm border border-slate-700"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          Cristalino
                        </button>

                        {/* Color Tab */}
                        <button
                          id="color-color-btn"
                          onClick={() => {
                            setColorMode("color");
                            resumeAudioContext();
                          }}
                          className={`py-2 rounded-lg font-display text-xs font-semibold transition-all ${
                            colorMode === "color"
                              ? "bg-amber-500/10 text-amber-300 border border-amber-500/20 shadow-sm"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          Color
                        </button>

                        {/* Hot Tab */}
                        <button
                          id="color-hot-btn"
                          onClick={() => {
                            setColorMode("hot");
                            resumeAudioContext();
                            resumeAudioContext();
                          }}
                          className={`py-2 rounded-lg font-display text-xs font-semibold transition-all ${
                            colorMode === "hot"
                              ? "bg-red-500/10 text-red-400 border border-red-500/20 shadow-sm"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          Hot
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Anti-suspend browser unlocking reminder on mobile */}
                  {!audioUnlocked && (
                    <motion.div
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5 text-amber-300 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 animate-bounce" />
                        <span>El audio del navegador móvil está en reposo.</span>
                      </div>
                      <button
                        id="activate-audio-btn"
                        onClick={resumeAudioContext}
                        className="px-2.5 py-1 rounded bg-amber-400 text-black font-semibold text-[10px] uppercase shadow-md active:scale-95 transition-all"
                      >
                        Activar
                      </button>
                    </motion.div>
                  )}

                  {/* Upload New Video and Export Buttons or Inline Progress bar */}
                  <div className="mt-1">
                    <AnimatePresence mode="wait">
                      {!videoUrl ? (
                        <button
                          disabled
                          className="w-full py-3.5 rounded-2xl bg-slate-800/40 border border-slate-800/80 text-slate-500 font-display font-semibold text-xs sm:text-sm cursor-not-allowed flex items-center justify-center gap-2"
                        >
                          <Download className="w-4 h-4 stroke-[2]" />
                          Esperando video...
                        </button>
                      ) : isExporting ? (
                        <motion.div
                          key="exporting-progress-area"
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 flex flex-col gap-3"
                        >
                          <div className="flex justify-between items-center text-xs font-mono">
                            <span className="text-slate-400 font-medium truncate">{exportProgress}</span>
                            <span className="text-lime-400 font-bold ml-2">{exportProgressPct}%</span>
                          </div>

                          {/* Progress bar and Cancel/Pause button */}
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800/50">
                              <div
                                style={{ width: `${exportProgressPct}%` }}
                                className="h-full bg-gradient-to-r from-lime-500 to-cyan-400 transition-all duration-300"
                              />
                            </div>
                            <button
                              id="cancel-export-btn"
                              onClick={cancelExport}
                              className="px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-semibold active:scale-95 transition-all"
                            >
                              Cancelar
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="action-buttons-area"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="flex flex-col sm:flex-row gap-3"
                        >
                          <button
                            id="upload-new-btn"
                            onClick={() => {
                              // Revoke URL and release memory
                              if (videoUrl) URL.revokeObjectURL(videoUrl);
                              setVideoFile(null);
                              setVideoUrl(null);
                            }}
                            className="flex-1 py-3.5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 font-display font-medium text-xs sm:text-sm active:scale-98 transition-all flex items-center justify-center gap-2"
                          >
                            <RotateCcw className="w-4 h-4" />
                            Subir otro video
                          </button>

                          <button
                            id="export-video-btn"
                            onClick={exportProcessedVideo}
                            className="flex-[1.5] py-3.5 rounded-2xl bg-gradient-to-r from-lime-400 to-lime-500 hover:from-lime-300 hover:to-lime-400 text-black font-display font-bold text-xs sm:text-sm shadow-xl shadow-lime-500/10 hover:shadow-lime-500/20 hover:scale-[1.01] active:scale-98 transition-all flex items-center justify-center gap-2"
                          >
                            <Download className="w-4 h-4 stroke-[2.5]" />
                            Exportar Video
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
        </main>
      </div>

      {/* Fallback Modal */}
      <AnimatePresence>
        {showFallbackModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-lime-400 to-cyan-400" />
              
              <div className="flex items-start gap-4 mt-2">
                <div className="p-3 rounded-xl bg-lime-400/10 text-lime-400 border border-lime-400/20 shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-lg text-white">
                    ¡Audio Masterizado con Éxito!
                  </h3>
                  <p className="text-slate-300 text-xs sm:text-sm mt-2 leading-relaxed">
                    Hemos procesado y descargado tu pista de audio masterizada en formato de alta fidelidad <strong>.wav</strong>.
                  </p>
                  <p className="text-slate-400 text-[11px] sm:text-xs mt-3 leading-relaxed bg-slate-950/50 border border-slate-800/60 rounded-xl p-3">
                    <strong>Nota de compatibilidad:</strong> Debido a limitaciones en el tamaño de subida o tiempos de espera del servidor gratuito (Render), el proceso automático de unión de video falló.
                    <br/><br/>
                    ¡Pero tu audio masterizado está 100% a salvo y se ha descargado! Puedes unir este archivo de audio con tu video original fácilmente usando cualquier editor (CapCut, Premiere, DaVinci Resolve) o una herramienta online gratuita.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                {fallbackWavBlob && (
                  <button
                    onClick={() => {
                      const audioDownloadLink = document.createElement("a");
                      audioDownloadLink.href = URL.createObjectURL(fallbackWavBlob);
                      const baseName = videoFile ? (videoFile.name.substring(0, videoFile.name.lastIndexOf('.')) || videoFile.name) : "audio";
                      audioDownloadLink.download = `masterizado-${baseName}.wav`;
                      document.body.appendChild(audioDownloadLink);
                      audioDownloadLink.click();
                      document.body.removeChild(audioDownloadLink);
                    }}
                    className="px-4 py-2.5 rounded-xl border border-slate-800 hover:border-slate-700 hover:bg-slate-800 text-slate-300 font-display font-medium text-xs sm:text-sm transition-all cursor-pointer"
                  >
                    Volver a Descargar Audio
                  </button>
                )}
                <button
                  onClick={() => setShowFallbackModal(false)}
                  className="px-5 py-2.5 rounded-xl bg-lime-400 text-black hover:bg-lime-300 font-display font-bold text-xs sm:text-sm transition-all active:scale-95 shadow-lg shadow-lime-400/10 cursor-pointer"
                >
                  Entendido
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
