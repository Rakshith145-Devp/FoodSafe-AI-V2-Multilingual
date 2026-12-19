import { useEffect, useRef, useState } from 'react';
import { Barcode, Camera, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { normalizeBarcodeCandidate } from '@/lib/barcode';

interface Props {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): {
    detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
  };
}

export default function BarcodeScannerModal({ open, onClose, onDetected }: Props) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const detectedRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (!open) return;

    detectedRef.current = false;
    setError(null);
    setStarting(true);

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId: number | null = null;
    let zxingControls: { stop: () => void } | null = null;

    const cleanup = () => {
      cancelled = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (zxingControls) {
        try {
          zxingControls.stop();
        } catch {
          // ignore cleanup errors
        }
        zxingControls = null;
      }
      if (stream) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        stream = null;
      }
    };

    const handleCode = (raw: string | null | undefined) => {
      if (cancelled || detectedRef.current) return;
      const valid = normalizeBarcodeCandidate(raw);
      if (!valid) return;
      detectedRef.current = true;
      cleanup();
      onDetectedRef.current(valid);
    };

    async function startScanner() {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStarting(false);
        setError(t('openFoodFacts.cameraUnavailable'));
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          cleanup();
          return;
        }

        const videoEl = videoRef.current;
        if (!videoEl) {
          cleanup();
          return;
        }
        videoEl.srcObject = stream;
        await videoEl.play();
        setStarting(false);

        const DetectorCtor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }).BarcodeDetector;
        if (typeof DetectorCtor === 'function') {
          const detector = new DetectorCtor({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'],
          });
          let lastCheck = 0;
          const tick = async (ts: number) => {
            if (cancelled || detectedRef.current) return;
            if (ts - lastCheck >= 220 && videoEl.readyState >= 2) {
              lastCheck = ts;
              try {
                const hits = await detector.detect(videoEl);
                for (const h of hits) {
                  if (h.rawValue) {
                    handleCode(h.rawValue);
                    if (detectedRef.current) return;
                  }
                }
              } catch {
                // continue scanning next frame
              }
            }
            rafId = requestAnimationFrame(tick);
          };
          rafId = requestAnimationFrame(tick);
          return;
        }

        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (cancelled) return;
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
        ]);
        const reader = new BrowserMultiFormatReader(hints);
        zxingControls = await reader.decodeFromStream(stream, videoEl, (result) => {
          if (result) {
            handleCode(result.getText());
          }
        });
      } catch {
        if (!cancelled) {
          setStarting(false);
          setError(t('openFoodFacts.cameraPermissionError'));
        }
      }
    }

    void startScanner();
    return cleanup;
  }, [open, onDetected, t]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-scanner-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#DCE2DA] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#ECEFE9] px-5 py-4">
          <div className="flex items-center gap-2">
            <Barcode className="h-5 w-5 text-[#1E4D3B]" />
            <h3 id="barcode-scanner-title" className="font-display text-base font-bold text-[#1B2420]">
              {t('openFoodFacts.scannerModalTitle')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('profileBuilder.cancel')}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCE2DA] text-[#526058] hover:bg-[#F3F6F4]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-xs leading-relaxed text-[#526058]">{t('openFoodFacts.scannerModalHint')}</p>

          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-[#DCE2DA] bg-[#101714]">
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            {!error && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-24 w-4/5 rounded-xl border-2 border-[#A3C4B1]/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
            )}
            {starting && !error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#101714]/80 text-white">
                <Camera className="h-6 w-6 animate-pulse text-[#A3C4B1]" />
                <span className="text-xs font-medium">{t('openFoodFacts.scannerStarting')}</span>
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] px-3.5 py-2.5 text-xs text-[#8F201B]">
              {error}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-xs font-semibold text-[#526058] hover:bg-[#F3F6F4]"
            >
              {t('profileBuilder.cancel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
