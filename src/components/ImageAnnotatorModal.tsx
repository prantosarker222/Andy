import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, PenTool, RotateCcw, X } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

interface Stroke {
  points: Array<{ x: number; y: number }>;
  color: string;
}

export const ImageAnnotatorModal: React.FC = () => {
  const { snippingImage, setSnippingImage, addAttachment } = useAnddyStore();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<'crop' | 'pen'>('crop');
  const [penColor, setPenColor] = useState('#ef4444');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);

  const redraw = (
    curStrokes = strokes,
    curCrop = cropRect,
    draftStroke: Stroke | null = null,
  ) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const allStrokes = draftStroke ? [...curStrokes, draftStroke] : curStrokes;
    for (const s of allStrokes) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(3, Math.round(canvas.width / 260));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x, s.points[i].y);
      }
      ctx.stroke();
    }

    if (curCrop && Math.abs(curCrop.w) > 8 && Math.abs(curCrop.h) > 8) {
      const rx = curCrop.w >= 0 ? curCrop.x : curCrop.x + curCrop.w;
      const ry = curCrop.h >= 0 ? curCrop.y : curCrop.y + curCrop.h;
      const rw = Math.abs(curCrop.w);
      const rh = Math.abs(curCrop.h);

      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.fillRect(0, 0, canvas.width, ry);
      ctx.fillRect(0, ry, rx, rh);
      ctx.fillRect(rx + rw, ry, canvas.width - (rx + rw), rh);
      ctx.fillRect(0, ry + rh, canvas.width, canvas.height - (ry + rh));

      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = Math.max(2, Math.round(canvas.width / 350));
      ctx.strokeRect(rx, ry, rw, rh);
    }
  };

  useEffect(() => {
    if (!snippingImage?.dataUrl) return;
    setStrokes([]);
    setCropRect(null);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = img.naturalWidth || 1280;
      canvas.height = img.naturalHeight || 720;
      redraw([], null, null);
    };
    img.src = snippingImage.dataUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snippingImage?.dataUrl]);

  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, cropRect]);

  if (!snippingImage) return null;

  const getCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getCoords(e);
    dragStartRef.current = pt;
    if (tool === 'pen') {
      activeStrokeRef.current = { points: [pt], color: penColor };
    } else {
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
    }
  };

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return;
    const pt = getCoords(e);
    if (tool === 'pen' && activeStrokeRef.current) {
      activeStrokeRef.current.points.push(pt);
      redraw(strokes, cropRect, activeStrokeRef.current);
    } else if (tool === 'crop') {
      const next = {
        x: dragStartRef.current.x,
        y: dragStartRef.current.y,
        w: pt.x - dragStartRef.current.x,
        h: pt.y - dragStartRef.current.y,
      };
      setCropRect(next);
      redraw(strokes, next, null);
    }
  };

  const handleUp = () => {
    if (tool === 'pen' && activeStrokeRef.current) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (finished.points.length > 1) {
        setStrokes((prev) => [...prev, finished]);
      }
    }
    dragStartRef.current = null;
  };

  const exportAndAttach = () => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;

    // Render clean image + strokes (without dark crop mask)
    const cleanCanvas = document.createElement('canvas');
    const hasCrop = cropRect && Math.abs(cropRect.w) > 16 && Math.abs(cropRect.h) > 16;
    const rx = hasCrop ? Math.max(0, Math.round(cropRect!.w >= 0 ? cropRect!.x : cropRect!.x + cropRect!.w)) : 0;
    const ry = hasCrop ? Math.max(0, Math.round(cropRect!.h >= 0 ? cropRect!.y : cropRect!.y + cropRect!.h)) : 0;
    const rw = hasCrop ? Math.min(canvas.width - rx, Math.round(Math.abs(cropRect!.w))) : canvas.width;
    const rh = hasCrop ? Math.min(canvas.height - ry, Math.round(Math.abs(cropRect!.h))) : canvas.height;

    cleanCanvas.width = rw;
    cleanCanvas.height = rh;
    const ctx = cleanCanvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(img, rx, ry, rw, rh, 0, 0, rw, rh);
    for (const s of strokes) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(3, Math.round(canvas.width / 260));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.points[0].x - rx, s.points[0].y - ry);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x - rx, s.points[i].y - ry);
      }
      ctx.stroke();
    }

    const outDataUrl = cleanCanvas.toDataURL('image/png');
    addAttachment({
      name: `snip-${Date.now().toString().slice(-4)}.png`,
      content: '[Snip Region & Annotation attached]',
      kind: 'image',
      mimeType: 'image/png',
      dataUrl: outDataUrl,
    });
    setSnippingImage(null);
  };

  return (
    <div className="modal-backdrop" onClick={() => setSnippingImage(null)}>
      <div
        className="modal-card"
        style={{ width: 'min(980px, 94vw)', maxHeight: '90vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700 }}>Snip & Annotate Screen</span>
            <button
              className={`pill-btn ${tool === 'crop' ? 'active' : ''}`}
              onClick={() => setTool('crop')}
            >
              <Crop size={12} /> Crop Region
            </button>
            <button
              className={`pill-btn ${tool === 'pen' ? 'active' : ''}`}
              onClick={() => setTool('pen')}
            >
              <PenTool size={12} /> Draw Pen
            </button>
            {(['#ef4444', '#f59e0b', '#14b8a6'] as const).map((clr) => (
              <button
                key={clr}
                onClick={() => { setPenColor(clr); setTool('pen'); }}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  background: clr,
                  border: penColor === clr ? '2px solid #fff' : '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                }}
                title="Pen color"
              />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={() => {
                setStrokes([]);
                setCropRect(null);
              }}
            >
              <RotateCcw size={12} /> Reset
            </button>
            <button className="btn btn-primary btn-sm" onClick={exportAndAttach}>
              <Check size={13} /> Attach Snip
            </button>
            <button className="icon-btn" onClick={() => setSnippingImage(null)}>
              <X size={16} />
            </button>
          </div>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: 12, display: 'flex', justifyContent: 'center', alignItems: 'center', background: '#05070b' }}>
          <canvas
            ref={canvasRef}
            onMouseDown={handleDown}
            onMouseMove={handleMove}
            onMouseUp={handleUp}
            onMouseLeave={handleUp}
            style={{
              maxWidth: '100%',
              maxHeight: '72vh',
              cursor: tool === 'crop' ? 'crosshair' : 'cell',
              borderRadius: 6,
              border: '1px solid var(--border-subtle)',
            }}
          />
        </div>
      </div>
    </div>
  );
};
