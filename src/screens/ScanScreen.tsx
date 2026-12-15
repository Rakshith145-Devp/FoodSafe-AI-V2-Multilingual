import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  FileText,
  ImageUp,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import scanGuideImg from '@/assets/images/scan_guide_label_1797313084828.jpg';
import { checkQuality, prepareScanImage, preprocessForOcr, toThumb } from '@/lib/imaging';
import { runOcr } from '@/lib/ocr';
import { extractWithGeminiVision, VisionApiError } from '@/lib/vision';
import { createScanResult, createVisionScanResult } from '@/lib/analysis';
import { SAMPLES, type SampleLabel } from '@/data/samples';
import { Card, SectionTitle, cn } from '@/lib/ui';
import type { Profile, ScanResult } from '@/types';

type Phase = 'idle' | 'ready' | 'processing' | 'lowquality' | 'done';
type EngineMode = 'auto' | 'tesseract';

const MAX_PHOTOS = 5;

interface Props {
  profile: Profile;
  onComplete: (result: ScanResult) => void;
  onViewResult: (id: string) => void;
  onBackToDashboard: () => void;
  onGoToProfile: () => void;
}

export default function ScanScreen({
  profile,
  onComplete,
  onViewResult,
  onBackToDashboard,
  onGoToProfile,
}: Props) {
  const { t } = useTranslation();
  const [images, setImages] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState(0);
  const [lastId, setLastId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ScanResult | null>(null);
  const [engineMode, setEngineMode] = useState<EngineMode>('auto');
  const [readingFiles, setReadingFiles] = useState(false);
  const [guideImgFailed, setGuideImgFailed] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanRunIdRef = useRef(0);

  useEffect(() => {
    return () => {
      scanRunIdRef.current += 1;
      scanAbortRef.current?.abort();
    };
  }, []);

  const hasProfile = profile.allergies.length + profile.diets.length + profile.health.length > 0;
  const tips = t('scan.tips', { returnObjects: true }) as string[];

  const cancelScan = () => {
    scanRunIdRef.current += 1;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setPhase(images.length > 0 ? 'ready' : 'idle');
    setProgress(0);
    setMessage(t('scan.cancelledMsg'));
  };

  const reset = () => {
    scanRunIdRef.current += 1;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setImages([]);
    setPhase('idle');
    setMessage('');
    setProgress(0);
    setLastId(null);
    setLastResult(null);
  };

  const removeImage = (index: number) => {
    setImages((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) {
        setPhase('idle');
        setMessage('');
        setLastId(null);
        setLastResult(null);
      }
      return next;
    });
  };

  const runTesseractBatch = async (
    srcs: string[],
    thumbUrls: string[],
    runId: number,
    signal: AbortSignal,
    fallbackReason?: string
  ) => {
    const isCancelled = () => signal.aborted || scanRunIdRef.current !== runId;
    if (isCancelled()) return;

    setMessage(fallbackReason ? t('scan.stages.ocrFallbackStart') : t('scan.stages.ocrQuality'));
    setProgress(0.25);

    const textParts: string[] = [];
    const confidences: number[] = [];
    let rejectedQuality = 0;
    let lastQualityMsg = '';
    let ocrErrorMsg = '';

    for (let i = 0; i < srcs.length; i++) {
      if (isCancelled()) return;
      const src = srcs[i];
      const quality = await checkQuality(src);
      if (isCancelled()) return;

      if (quality.blurry || quality.flat) {
        rejectedQuality++;
        lastQualityMsg = quality.blurry ? t('scan.errors.blurry') : t('scan.errors.flat');
        continue;
      }

      setMessage(
        srcs.length > 1
          ? t('scan.stages.ocrEnhanceMany', { current: i + 1, total: srcs.length })
          : t('scan.stages.ocrEnhance')
      );
      const processed = await preprocessForOcr(src);
      if (isCancelled()) return;

      setMessage(
        srcs.length > 1
          ? t('scan.stages.ocrReadingMany', { current: i + 1, total: srcs.length })
          : t('scan.stages.ocrReading')
      );
      const baseProg = 0.3 + (i / srcs.length) * 0.65;
      const span = 0.65 / srcs.length;
      try {
        const { text, confidence } = await runOcr(
          processed,
          (p) => {
            if (!isCancelled()) setProgress(baseProg + p * span);
          },
          signal
        );
        if (isCancelled()) return;
        if (text.trim().length > 0) {
          textParts.push(srcs.length > 1 ? `--- Photo ${i + 1} ---\n${text.trim()}` : text.trim());
          confidences.push(confidence);
        }
      } catch (err) {
        if (isCancelled()) return;
        ocrErrorMsg = err instanceof Error ? err.message : t('scan.errors.generic');
        break;
      }
    }

    if (isCancelled()) return;

    const combinedText = textParts.join('\n\n');
    if (combinedText.replace(/\s/g, '').length < 20) {
      setPhase('lowquality');
      const qualityNote =
        ocrErrorMsg ||
        (rejectedQuality === srcs.length && lastQualityMsg ? lastQualityMsg : t('scan.errors.noText'));
      setMessage(
        fallbackReason
          ? t('scan.errors.fallbackFailed', { reason: fallbackReason, detail: qualityNote })
          : qualityNote
      );
      return;
    }

    const avgConfidence =
      confidences.length > 0 ? confidences.reduce((sum, c) => sum + c, 0) / confidences.length : 0;

    const result = createScanResult({
      rawText: combinedText,
      source: 'ocr',
      confidence: avgConfidence,
      thumbUrls,
      photoCount: srcs.length,
      fallbackUsed: Boolean(fallbackReason),
      fallbackReason,
      profile,
    });
    onComplete(result);
    setLastId(result.id);
    setLastResult(result);
    setPhase('done');
    setProgress(1);
    setMessage(fallbackReason ? t('scan.done.ocrFallback') : t('scan.done.ocrOk'));
  };

  const processImages = async (srcs: string[]) => {
    if (srcs.length === 0) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;
    const runId = ++scanRunIdRef.current;
    const isCancelled = () => controller.signal.aborted || scanRunIdRef.current !== runId;

    setPhase('processing');
    setProgress(0.06);
    setLastId(null);
    setLastResult(null);

    let progressTimer: ReturnType<typeof setInterval> | undefined;

    try {
      const thumbSize = srcs.length > 1 ? 240 : 360;
      const visionMaxDim = srcs.length > 2 ? 1024 : 1280;
      const thumbUrls: string[] = [];
      const prepared: Array<{ mimeType: string; data: string }> = [];

      if (engineMode === 'tesseract') {
        for (let i = 0; i < srcs.length; i++) {
          if (isCancelled()) return;
          setMessage(
            srcs.length > 1
              ? t('scan.stages.preparingMany', { current: i + 1, total: srcs.length })
              : t('scan.stages.preparingOne')
          );
          thumbUrls.push(await toThumb(srcs[i], thumbSize));
          setProgress(0.06 + ((i + 1) / srcs.length) * 0.18);
        }
        if (isCancelled()) return;
        await runTesseractBatch(srcs, thumbUrls, runId, controller.signal);
        return;
      }

      for (let i = 0; i < srcs.length; i++) {
        if (isCancelled()) return;
        setMessage(
          srcs.length > 1
            ? t('scan.stages.preparingMany', { current: i + 1, total: srcs.length })
            : t('scan.stages.preparingOne')
        );
        const { thumbUrl, visionImage } = await prepareScanImage(srcs[i], thumbSize, visionMaxDim);
        thumbUrls.push(thumbUrl);
        prepared.push(visionImage);
        setProgress(0.06 + ((i + 1) / srcs.length) * 0.24);
      }

      if (isCancelled()) return;

      setProgress(0.35);
      setMessage(
        srcs.length > 1
          ? t('scan.stages.visionMany', { count: srcs.length })
          : t('scan.stages.visionOne')
      );

      try {
        setProgress(0.42);
        progressTimer = setInterval(() => {
          setProgress((p) => (p < 0.86 ? Math.min(0.86, p + 0.03) : p));
        }, 500);

        const { extraction } = await extractWithGeminiVision(prepared, controller.signal);
        clearInterval(progressTimer);
        progressTimer = undefined;
        if (isCancelled()) return;

        setProgress(0.94);

        const result = createVisionScanResult({
          vision: extraction,
          profile,
          thumbUrls,
          photoCount: srcs.length,
        });
        onComplete(result);
        setLastId(result.id);
        setLastResult(result);
        setPhase('done');
        setProgress(1);
        const lowLegibility =
          extraction.confidence < 30 ||
          (result.extracted.ingredients.length === 0 && extraction.rawText.replace(/\s/g, '').length < 20);
        setMessage(lowLegibility ? t('scan.done.visionLowLegibility') : t('scan.done.visionOk'));
      } catch (err) {
        if (progressTimer) {
          clearInterval(progressTimer);
          progressTimer = undefined;
        }
        if (isCancelled() || (err instanceof VisionApiError && err.code === 'CANCELLED')) {
          return;
        }
        const reason = err instanceof Error ? err.message : 'Gemini Vision unavailable';
        await runTesseractBatch(srcs, thumbUrls, runId, controller.signal, reason);
      }
    } catch (err) {
      if (isCancelled()) return;
      setPhase('lowquality');
      const detail = err instanceof Error && err.message ? err.message : t('scan.errors.generic');
      setMessage(detail);
    } finally {
      if (progressTimer) {
        clearInterval(progressTimer);
        progressTimer = undefined;
      }
      if (scanRunIdRef.current === runId) {
        scanAbortRef.current = null;
      }
    }
  };

  const runSample = async (s: SampleLabel) => {
    scanRunIdRef.current += 1;
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setImages([]);
    setPhase('processing');
    const localName = t(`samples.${s.id}.name`, { defaultValue: s.name });
    setMessage(t('scan.stages.loadingSample', { name: localName }));
    setProgress(0.5);
    await new Promise((r) => setTimeout(r, 380));
    const result = createScanResult({
      rawText: s.text,
      source: 'sample',
      thumbUrl: undefined,
      profile,
      fallbackName: s.name,
    });
    onComplete(result);
    setLastId(result.id);
    setLastResult(result);
    setPhase('done');
    setProgress(1);
    setMessage(t('scan.done.sampleOk'));
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      if (file.size === 0) {
        reject(new Error(t('scan.errors.emptyFile')));
        return;
      }
      if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)) {
        reject(new Error(t('scan.errors.heicUnsupported')));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(t('scan.errors.readError')));
      reader.readAsDataURL(file);
    });

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setReadingFiles(true);
    try {
      const remaining = Math.max(0, MAX_PHOTOS - images.length);
      const slice = picked.slice(0, remaining);
      const loaded = await Promise.all(slice.map(readFileAsDataUrl));
      const next = [...images, ...loaded].slice(0, MAX_PHOTOS);
      setImages(next);
      setPhase('ready');
      setLastId(null);
      setLastResult(null);
      setMessage(
        picked.length > remaining
          ? t('scan.maxPhotosNote', { added: slice.length, max: MAX_PHOTOS })
          : ''
      );
    } catch (err) {
      setPhase(images.length > 0 ? 'ready' : 'lowquality');
      setMessage(err instanceof Error && err.message ? err.message : t('scan.errors.readError'));
    } finally {
      setReadingFiles(false);
    }
  };

  const busy = phase === 'processing' || readingFiles;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToDashboard}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('scan.backToHome')}</span>
        </button>

        <div className="inline-flex rounded-xl border border-[#D4DDD6] bg-[#EFF3F0] p-1 text-xs font-semibold">
          <button
            type="button"
            disabled={busy}
            onClick={() => setEngineMode('auto')}
            className={cn(
              'min-h-[34px] rounded-lg px-3 py-1 transition whitespace-nowrap',
              engineMode === 'auto' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
            )}
          >
            {t('scan.engineGemini')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEngineMode('tesseract')}
            className={cn(
              'min-h-[34px] rounded-lg px-3 py-1 transition whitespace-nowrap',
              engineMode === 'tesseract' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
            )}
          >
            {t('scan.engineOcr')}
          </button>
        </div>
      </div>

      {!hasProfile && (
        <Card className="border-[#F3DA9E] bg-[#FEF9EC] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <p className="text-sm text-[#7A4907]">{t('scan.noProfileHint')}</p>
            </div>
            <button
              type="button"
              onClick={onGoToProfile}
              className="min-h-[40px] shrink-0 rounded-xl border border-[#D9A74A] bg-white px-3.5 py-2 text-xs font-semibold text-[#8A5308] transition hover:bg-[#FEF4D6]"
            >
              {t('scan.goToProfile')}
            </button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="p-6 lg:col-span-8">
          <SectionTitle
            icon={<Camera className="h-5 w-5 text-[#1E4D3B]" />}
            title={t('scan.title')}
            subtitle={t('scan.subtitle')}
          />

          {images.length > 0 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {images.map((src, idx) => (
                  <div
                    key={idx}
                    className="relative overflow-hidden rounded-xl border border-[#DCE2DA] bg-[#F7F6F2]"
                  >
                    <img
                      src={src}
                      alt={t('scan.photoTag', { num: idx + 1 })}
                      className="h-36 w-full object-cover"
                    />
                    <span className="absolute left-2 top-2 rounded-md bg-black/65 px-2 py-0.5 text-xs font-medium text-white">
                      {t('scan.photoTag', { num: idx + 1 })}
                    </span>
                    {!busy && (
                      <button
                        type="button"
                        onClick={() => removeImage(idx)}
                        className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white transition hover:bg-black/85"
                        aria-label={t('scan.removePhoto', { num: idx + 1 })}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}

                {!busy && images.length < MAX_PHOTOS && (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="flex h-36 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#C7D4CB] bg-[#FAF9F6] p-3 text-center transition hover:border-[#1E4D3B] hover:bg-[#EEF5F0]"
                  >
                    <Plus className="h-6 w-6 text-[#3B5E4C]" />
                    <span className="text-xs font-semibold text-[#1B2420]">{t('scan.addAnother')}</span>
                    <span className="text-xs text-[#526058]">
                      {t('scan.addAnotherHint', { count: images.length, max: MAX_PHOTOS })}
                    </span>
                  </button>
                )}
              </div>

              {message && !busy && phase === 'ready' && (
                <p className="text-xs font-medium text-[#8A5308]">{message}</p>
              )}

              {busy && (
                <div className="rounded-xl border border-[#C5DACA] bg-[#EEF5F0] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-[#1E4D3B]">
                      <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
                      <span className="truncate">
                        {readingFiles ? t('scan.stages.loadingFiles') : message}
                      </span>
                    </div>
                    {phase === 'processing' && (
                      <button
                        type="button"
                        onClick={cancelScan}
                        className="min-h-[36px] shrink-0 rounded-lg border border-[#C5DACA] bg-white px-3 py-1 text-xs font-semibold text-[#1B2420] hover:bg-[#F7F6F2]"
                      >
                        {t('scan.cancel')}
                      </button>
                    )}
                  </div>
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white">
                    <div
                      className="h-full rounded-full bg-[#1E4D3B] transition-all duration-300"
                      style={{ width: Math.round(progress * 100) + '%' }}
                    />
                  </div>
                </div>
              )}

              {!busy && phase === 'lowquality' && (
                <div className="rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" />
                    <div>
                      <p className="text-sm font-bold text-[#8F201B]">{t('scan.errors.title')}</p>
                      <p className="mt-1 text-sm leading-relaxed text-[#8F201B]">{message}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => camRef.current?.click()}
                          className="min-h-[40px] rounded-xl bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B]"
                        >
                          {t('scan.errors.retakeCamera')}
                        </button>
                        <button
                          type="button"
                          onClick={() => fileRef.current?.click()}
                          className="min-h-[40px] rounded-xl border border-[#E5ACA8] bg-white px-4 py-2 text-xs font-semibold text-[#8F201B] hover:bg-[#FDF3F2]"
                        >
                          {t('scan.errors.chooseAnother')}
                        </button>
                        <button
                          type="button"
                          onClick={reset}
                          className="min-h-[40px] rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-xs font-semibold text-[#526058] hover:bg-[#F7F6F2]"
                        >
                          {t('scan.clearAll')}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!busy && (phase === 'ready' || phase === 'done' || phase === 'idle') && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => processImages(images)}
                    className="min-h-[44px] rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
                  >
                    {phase === 'done'
                      ? t('scan.rerun')
                      : images.length === 1
                        ? t('scan.analyzeOne')
                        : t('scan.analyzeMany', { count: images.length })}
                  </button>
                  {images.length < MAX_PHOTOS && (
                    <button
                      type="button"
                      onClick={() => camRef.current?.click()}
                      className="min-h-[44px] rounded-xl border border-[#D4DDD6] bg-white px-4 py-2.5 text-sm font-semibold text-[#1B2420] transition hover:bg-[#F3F6F4]"
                    >
                      {t('scan.addCamera')}
                    </button>
                  )}
                  {lastId && phase === 'done' && (
                    <button
                      type="button"
                      onClick={() => onViewResult(lastId)}
                      className="min-h-[44px] rounded-xl border border-[#1E4D3B] bg-[#EEF5F0] px-4 py-2.5 text-sm font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3]"
                    >
                      {t('scan.viewResults')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={reset}
                    className="ml-auto min-h-[40px] rounded-xl px-3 py-2 text-xs font-semibold text-[#526058] hover:bg-[#F3F6F4] hover:text-[#1B2420]"
                  >
                    {t('scan.clearAll')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => camRef.current?.click()}
                disabled={busy}
                className="flex min-h-[168px] flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-[#8DB59E] bg-[#EEF5F0]/70 p-6 text-center transition hover:border-[#1E4D3B] hover:bg-[#EEF5F0] disabled:opacity-50"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-[#1E4D3B] shadow-sm">
                  <Camera className="h-6 w-6" />
                </div>
                <span className="text-sm font-bold text-[#1B2420]">{t('scan.openCamera')}</span>
                <span className="text-xs leading-relaxed text-[#526058]">{t('scan.openCameraHint')}</span>
              </button>

              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="flex min-h-[168px] flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-[#D4DDD6] bg-[#FAF9F6] p-6 text-center transition hover:border-[#1E4D3B] hover:bg-[#EEF5F0]/50 disabled:opacity-50"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-[#3B5E4C] shadow-sm">
                  <ImageUp className="h-6 w-6" />
                </div>
                <span className="text-sm font-bold text-[#1B2420]">{t('scan.uploadImages')}</span>
                <span className="text-xs leading-relaxed text-[#526058]">{t('scan.uploadImagesHint')}</span>
              </button>
            </div>
          )}

          {busy && images.length === 0 && (
            <div className="mt-4 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] p-4">
              <div className="flex items-center gap-2.5 text-sm font-medium text-[#1E4D3B]">
                <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
                <span>{readingFiles ? t('scan.stages.loadingFiles') : message}</span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white">
                <div
                  className="h-full rounded-full bg-[#1E4D3B] transition-all duration-300"
                  style={{ width: Math.round(progress * 100) + '%' }}
                />
              </div>
            </div>
          )}

          {!busy && phase === 'lowquality' && images.length === 0 && message && (
            <div className="mt-4 rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] p-4 text-sm text-[#8F201B]">
              {message}
            </div>
          )}

          <input
            ref={camRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={onPick}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={onPick}
          />
        </Card>

        <Card className="overflow-hidden lg:col-span-4">
          <div className="h-44 bg-[#E8EFEA]">
            {!guideImgFailed ? (
              <img
                src={scanGuideImg}
                alt={t('scan.tipsTitle')}
                referrerPolicy="no-referrer"
                onError={() => setGuideImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#E6EDE8]">
                <Camera className="h-10 w-10 text-[#1E4D3B]" />
              </div>
            )}
          </div>
          <div className="p-5">
            <h3 className="font-display text-sm font-bold text-[#1B2420]">{t('scan.tipsTitle')}</h3>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#526058]">
              {Array.isArray(tips) &&
                tips.map((tip, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-0.5 font-mono text-[11px] font-bold text-[#1E4D3B] tabular-nums">
                      0{i + 1}.
                    </span>
                    <span>{tip}</span>
                  </li>
                ))}
            </ul>
          </div>
        </Card>
      </div>

      {phase === 'done' && (
        <Card
          className={cn(
            'p-4',
            lastResult?.fallbackUsed ? 'border-[#F3DA9E] bg-[#FEF9EC]' : 'border-[#C5DACA] bg-[#EEF5F0]'
          )}
        >
          <div className="flex flex-wrap items-center gap-3">
            {lastResult?.fallbackUsed ? (
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#B45309]" />
            ) : (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#1E4D3B]" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'text-sm font-semibold',
                  lastResult?.fallbackUsed ? 'text-[#8A5308]' : 'text-[#1E4D3B]'
                )}
              >
                {lastResult?.fallbackUsed
                  ? t('scan.done.fallbackBanner')
                  : t('scan.done.savedBanner', { detail: message })}
              </p>
              {lastResult?.fallbackUsed && lastResult.fallbackReason && (
                <p className="mt-0.5 text-xs text-[#7A4907]">
                  {t('scan.done.fallbackReason', { reason: lastResult.fallbackReason })}
                </p>
              )}
            </div>
            {lastId && (
              <button
                type="button"
                onClick={() => onViewResult(lastId)}
                className="ml-auto min-h-[42px] shrink-0 rounded-xl bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163A2C]"
              >
                {t('scan.viewResults')}
              </button>
            )}
          </div>
        </Card>
      )}

      <Card className="p-6">
        <SectionTitle
          icon={<FileText className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('scan.samplesTitle')}
          subtitle={t('scan.samplesSubtitle')}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SAMPLES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => runSample(s)}
              disabled={busy}
              className="flex flex-col justify-between rounded-xl border border-[#DCE2DA] bg-[#FAF9F6] p-4 text-left transition hover:border-[#1E4D3B] hover:bg-[#EEF5F0]/50 disabled:opacity-50"
            >
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold text-[#1B2420]">
                    {t(`samples.${s.id}.name`, { defaultValue: s.name })}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-[#526058]">{t('scan.sampleTag')}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#526058]">
                  {t(`samples.${s.id}.note`, { defaultValue: s.note })}
                </p>
              </div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
