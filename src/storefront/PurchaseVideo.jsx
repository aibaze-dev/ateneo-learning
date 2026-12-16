import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Volume2 } from 'lucide-react';
import { quizCopy } from '../../shared/quiz-copy.js';
import { postLabels } from '../../shared/purchase-copy.js';
import { videoSource } from '../../shared/post-purchase.js';
import { usePreviewSection } from './PreviewEditing.jsx';

// Optional VSL. `editKey` marks the section for the panel preview; outside it, it is inert.
export function Video({ video, children, autoPlay = false, language, position, editKey = 'postPurchaseVideo', labels = postLabels(), preview = false, forceError = false }) {
  const edit = usePreviewSection();
  const [failed, setFailed] = useState(false);
  const [nativeRatio, setNativeRatio] = useState(null);
  const player = useRef(null);
  const source = videoSource(video.url, { autoPlay });
  const [needsSound, setNeedsSound] = useState(false);
  // Request audible playback first. A blocked request is different from a user
  // pressing pause, an interrupted load or an unsupported video.
  useEffect(() => {
    const element = player.current;
    if (!element || !autoPlay) return;
    let active = true;
    element.muted = false;
    setNeedsSound(false);
    element.play()?.catch(error => {
      if (!active || error.name !== 'NotAllowedError') return;
      element.muted = true;
      setNeedsSound(true);
      element.play()?.catch(() => {});
    });
    return () => {
      active = false;
      element.pause();
    };
  }, [autoPlay, source?.src, forceError]);

  function enableSound() {
    const element = player.current;
    if (!element) return;
    element.muted = false;
    element.play()?.then(() => setNeedsSound(false), () => setNeedsSound(true));
  }
  if (!video.enabled || !source) return null;
  const format = video.format && video.format !== 'auto' ? video.format : source.format;
  const ratio = format === 'reel' ? 9 / 16 : format === 'landscape' ? 16 / 9 : nativeRatio ?? 16 / 9;
  function measureVideo(event) {
    const { videoWidth, videoHeight } = event.currentTarget;
    if (!autoPlay && position?.current?.src === source.src && position.current.time < event.currentTarget.duration) {
      event.currentTarget.currentTime = position.current.time;
    }
    if (videoWidth && videoHeight) setNativeRatio(videoWidth / videoHeight);
  }
  function rememberTime(event) {
    const element = event.currentTarget;
    if (position) position.current = { src: source.src, time: element.ended ? 0 : element.currentTime };
  }
  return <div {...edit(editKey)} className="purchase-video" data-portrait={ratio < 1} style={{ '--vsl-ratio': ratio }}>
    {video.title && <h3>{video.title}</h3>}
    {source.kind === 'embed'
      ? <iframe src={source.src} title={video.title || labels.videoTitle} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      : failed || forceError ? <p role="status" className="purchase-notice">{labels.videoError}</p>
        : <div className="purchase-player">
          <video ref={player} src={source.src} autoPlay={autoPlay} controls playsInline preload={autoPlay ? 'auto' : 'metadata'}
            onLoadedMetadata={measureVideo} onTimeUpdate={rememberTime} onError={() => setFailed(true)}
            onVolumeChange={event => { if (!event.currentTarget.muted) setNeedsSound(false); }}>{labels.videoUnsupported}</video>
          {needsSound && <button type="button" className="purchase-unmute" onClick={enableSound}>
            <Volume2 aria-hidden="true" />{quizCopy(null, language).videoUnmute}
          </button>}
        </div>}
    {children}
    <a onClick={event => { if (preview) event.preventDefault(); }} href={video.url} target="_blank" rel="noreferrer">{labels.videoOpen}<ExternalLink aria-hidden="true" /></a>
  </div>;
}
