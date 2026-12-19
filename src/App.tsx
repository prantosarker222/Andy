import React, { useRef, useState } from 'react';
import { AssistantDrawer } from './components/AssistantDrawer';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { ImageAnnotatorModal } from './components/ImageAnnotatorModal';
import { PreviewModals } from './components/PreviewModals';
import { SettingsModal } from './components/SettingsModal';
import { SpotlightHud } from './components/SpotlightHud';
import { TitleBar } from './components/TitleBar';
import { AnddyProvider, useAnddyStore } from './state/useAnddyStore';

const AppShell: React.FC = () => {
  const { showSidebar, showDrawer } = useAnddyStore();
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('andy_sidebar_w'));
    return saved >= 180 && saved <= 440 ? saved : 264;
  });
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('andy_drawer_w'));
    return saved >= 240 && saved <= 560 ? saved : 356;
  });
  const dragRef = useRef<{ side: 'left' | 'right'; startX: number; startW: number } | null>(null);

  const startResize = (side: 'left' | 'right', e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = {
      side,
      startX: e.clientX,
      startW: side === 'left' ? sidebarWidth : drawerWidth,
    };
    const onMove = (mv: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = mv.clientX - dragRef.current.startX;
      if (dragRef.current.side === 'left') {
        const next = Math.min(440, Math.max(180, dragRef.current.startW + dx));
        setSidebarWidth(next);
        localStorage.setItem('andy_sidebar_w', String(next));
      } else {
        const next = Math.min(560, Math.max(240, dragRef.current.startW - dx));
        setDrawerWidth(next);
        localStorage.setItem('andy_drawer_w', String(next));
      }
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="anddy-shell">
      <TitleBar />
      <div className="anddy-body">
        {showSidebar && (
          <>
            <ChatSidebar width={sidebarWidth} />
            <div className="resize-handle" onMouseDown={(e) => startResize('left', e)} title="Drag to resize sidebar" />
          </>
        )}
        <ChatView />
        {showDrawer && (
          <>
            <div className="resize-handle" onMouseDown={(e) => startResize('right', e)} title="Drag to resize Assistant panel" />
            <AssistantDrawer width={drawerWidth} />
          </>
        )}
      </div>
      <SettingsModal />
      <CommandPalette />
      <PreviewModals />
      <ImageAnnotatorModal />
    </div>
  );
};

export const App: React.FC = () => {
  const isHud = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('hud') === '1';
  return <AnddyProvider>{isHud ? <SpotlightHud /> : <AppShell />}</AnddyProvider>;
};

export default App;
