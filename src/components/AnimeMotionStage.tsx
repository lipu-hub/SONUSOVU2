import React, { useEffect, useRef } from 'react';
import type { CameraFocalPoint, ManhwaAspectMode, SceneMotionEffect } from '../types/manhwa';

interface AnimeMotionStageProps {
  imageUrl: string;
  title: string;
  naturalWidth: number;
  naturalHeight: number;
  aspectMode: ManhwaAspectMode;
  motion: SceneMotionEffect;
  focalPoint?: CameraFocalPoint;
  durationSec: number;
  isPlaying: boolean;
}

/**
 * Clean 16:9 YouTube Manhwa Explanation Stage:
 * Renders razor-sharp original manhwa panels with color-matched ambient cinema
 * framing and story/character-guided camera pan & zoom — zero mesh warping.
 */
export const AnimeMotionStage: React.FC<AnimeMotionStageProps> = ({
  imageUrl,
  title,
  naturalWidth,
  naturalHeight,
  aspectMode,
  motion,
  focalPoint,
  durationSec,
  isPlaying,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const startTimeRef = useRef<number>(performance.now());

  useEffect(() => {
    startTimeRef.current = performance.now();
  }, [imageUrl, motion, focalPoint]);

  useEffect(() => {
    const img = new Image();
    img.src = imageUrl;
    imgRef.current = img;
    return () => {
      if (imgRef.current === img) {
        imgRef.current = null;
      }
    };
  }, [imageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const renderFrame = (now: number) => {
      const t = (now - startTimeRef.current) / 1000;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const cw = Math.max(640, Math.round(canvas.clientWidth * dpr));
      const ch = Math.max(360, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      ctx.clearRect(0, 0, cw, ch);
      ctx.fillStyle = '#07090d';
      ctx.fillRect(0, 0, cw, ch);

      const img = imgRef.current;
      if (!img || !img.complete || img.naturalWidth <= 0) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const iw = img.naturalWidth || Math.max(1, naturalWidth);
      const ih = img.naturalHeight || Math.max(1, naturalHeight);
      const imgAspect = iw / ih;
      const stageAspect = cw / ch;

      // Ambient widescreen cinema backdrop behind vertical panels
      if (aspectMode !== 'laptop_crop') {
        ctx.save();
        ctx.filter = 'blur(26px) brightness(0.62) saturate(1.10)';
        const bgScale = Math.max(cw / iw, ch / ih) * 1.08;
        const bw = iw * bgScale;
        const bh = ih * bgScale;
        ctx.drawImage(img, (cw - bw) / 2, (ch - bh) / 2, bw, bh);
        ctx.restore();
      }

      let panelW = cw;
      let panelH = ch;
      if (aspectMode !== 'laptop_crop') {
        const padFactor = aspectMode === 'laptop_split' ? 0.95 : 0.92;
        if (imgAspect > stageAspect) {
          panelW = cw * padFactor;
          panelH = panelW / imgAspect;
        } else {
          panelH = ch * padFactor;
          panelW = panelH * imgAspect;
        }
      } else {
        const fillScale = Math.max(cw / iw, ch / ih);
        panelW = iw * fillScale;
        panelH = ih * fillScale;
      }

      const panelX = (cw - panelW) / 2;
      const panelY = (ch - panelH) / 2;

      const dur = Math.max(4, durationSec);
      const loopProg = isPlaying
        ? (t % dur) / dur
        : Math.min(1, ((t % (dur * 1.4)) / (dur * 1.4)) * 0.72);
      // Smoothstep easing so character tracking feels organic and listener-friendly
      const eased = loopProg * loopProg * (3 - 2 * loopProg);

      const clampPct = (v: unknown, fb: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(15, Math.min(85, n)) : fb;
      };
      let sx = clampPct(focalPoint?.startX, 50) / 100;
      let sy = clampPct(focalPoint?.startY, 38) / 100;
      let ex = clampPct(focalPoint?.endX, 50) / 100;
      let ey = clampPct(focalPoint?.endY, 46) / 100;

      let camZoom = Math.min(1.22, 1.06 + eased * 0.14);
      if (motion === 'slow_zoom_out') {
        camZoom = Math.max(1.06, 1.22 - eased * 0.14);
      } else if (motion === 'pan_up') {
        camZoom = 1.16;
        if (Math.abs(ey - sy) < 0.08) {
          sy = Math.min(0.82, Math.max(0.65, sy));
          ey = Math.max(0.18, sy - 0.36);
        }
      } else if (motion === 'pan_down') {
        camZoom = 1.16;
        if (Math.abs(ey - sy) < 0.08) {
          sy = Math.max(0.18, Math.min(0.35, sy));
          ey = Math.min(0.82, sy + 0.36);
        }
      } else if (motion === 'pan_across') {
        camZoom = 1.16;
        if (Math.abs(ex - sx) < 0.08) {
          sx = 0.25;
          ex = 0.75;
        }
      }

      const fx = sx + (ex - sx) * eased;
      const fy = sy + (ey - sy) * eased;

      ctx.save();
      ctx.beginPath();
      if (aspectMode === 'laptop_crop') {
        ctx.rect(0, 0, cw, ch);
      } else {
        ctx.roundRect(panelX, panelY, panelW, panelH, 8);
      }
      ctx.clip();

      const drawWorldW = panelW * camZoom;
      const drawWorldH = panelH * camZoom;
      const centerTargetX = aspectMode === 'laptop_crop' ? cw / 2 : panelX + panelW / 2;
      const centerTargetY = aspectMode === 'laptop_crop' ? ch / 2 : panelY + panelH / 2;
      const rawWorldX = centerTargetX - fx * drawWorldW;
      const rawWorldY = centerTargetY - fy * drawWorldH;

      const minX = aspectMode === 'laptop_crop' ? cw - drawWorldW : panelX + panelW - drawWorldW;
      const maxX = aspectMode === 'laptop_crop' ? 0 : panelX;
      const minY = aspectMode === 'laptop_crop' ? ch - drawWorldH : panelY + panelH - drawWorldH;
      const maxY = aspectMode === 'laptop_crop' ? 0 : panelY;

      const worldX = Math.max(minX, Math.min(maxX, rawWorldX));
      const worldY = Math.max(minY, Math.min(maxY, rawWorldY));

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, worldX, worldY, drawWorldW, drawWorldH);
      ctx.restore();

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [aspectMode, durationSec, focalPoint, isPlaying, motion, naturalHeight, naturalWidth]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={title}
      data-testid="anime-motion-stage-canvas"
      className="h-full w-full block"
    />
  );
};
