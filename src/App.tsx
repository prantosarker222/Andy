import React, { useEffect, useRef, useState } from 'react';
import { AssistantDrawer } from './components/AssistantDrawer';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { ImageAnnotatorModal } from './components/ImageAnnotatorModal';
import { NewChatSetupModal } from './components/NewChatSetupModal';
import { PreviewModals } from './components/PreviewModals';
import { SettingsModal } from './components/SettingsModal';
import { SpotlightHud } from './components/SpotlightHud';
import { TitleBar } from './components/TitleBar';
import { AnddyProvider, useAnddyStore } from './state/useAnddyStore';

const AppShell: React.FC = () => {
  const { showSidebar, setShowSidebar, showDrawer, setShowDrawer } = useAnddyStore();
  const [windowWidth, setWindowWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('andy_sidebar_w'));
    return saved >= 200 && saved <= 420 ? saved : 256;
  });
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('andy_drawer_w'));
    return saved >= 260 && saved <= 920 ? saved : 360;
  });
  const [isResizing, setIsResizing] = useState(false);
  const dragRef = useRef<{ side: 'left' | 'right'; startX: number; startW: number } | null>(null);

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isCompactViewport = windowWidth < 900;
  const isSidebarOverlay = isCompactViewport;
  const isDrawerOverlay = isCompactViewport || (windowWidth < 1160 && showSidebar && showDrawer);

  // Guarantee center ChatView always gets at least ~400px when panels are docked side-by-side
  const maxDockedBudget = Math.max(420, windowWidth - 400);
  let effectiveSidebarW = isSidebarOverlay ? Math.min(280, Math.max(220, windowWidth - 48)) : sidebarWidth;
  let effectiveDrawerW = isDrawerOverlay ? Math.min(drawerWidth, Math.max(280, windowWidth - 44)) : drawerWidth;

  if (!isSidebarOverlay && !isDrawerOverlay && showSidebar && showDrawer) {
    const total = effectiveSidebarW + effectiveDrawerW;
    if (total > maxDockedBudget) {
      const ratio = maxDockedBudget / total;
      effectiveSidebarW = Math.max(200, Math.round(effectiveSidebarW * ratio));
      effectiveDrawerW = Math.max(260, Math.round(effectiveDrawerW * ratio));
    }
  } else if (!isSidebarOverlay && showSidebar && effectiveSidebarW > windowWidth - 380) {
    effectiveSidebarW = Math.max(200, windowWidth - 380);
  } else if (!isDrawerOverlay && showDrawer && effectiveDrawerW > windowWidth - 380) {
    effectiveDrawerW = Math.max(260, windowWidth - 380);
  }

  const startResize = (side: 'left' | 'right', e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    document.body.style.userSelect = 'none';
    dragRef.current = {
      side,
      startX: e.clientX,
      startW: side === 'left' ? sidebarWidth : drawerWidth,
    };
    const onMove = (mv: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = mv.clientX - dragRef.current.startX;
      if (dragRef.current.side === 'left') {
        const next = Math.min(420, Math.max(200, dragRef.current.startW + dx));
        setSidebarWidth(next);
        localStorage.setItem('andy_sidebar_w', String(next));
      } else {
        const maxDrawer = Math.min(920, Math.max(360, window.innerWidth - 360));
        const next = Math.min(maxDrawer, Math.max(260, dragRef.current.startW - dx));
        setDrawerWidth(next);
        localStorage.setItem('andy_drawer_w', String(next));
      }
    };
    const onUp = () => {
      dragRef.current = null;
      setIsResizing(false);
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const hasOverlay = (isSidebarOverlay && showSidebar) || (isDrawerOverlay && showDrawer);

  return (
    <div className="anddy-shell">
      {isResizing && <div className="resize-drag-shield" aria-hidden="true" />}
      <TitleBar />
      <div className="anddy-body">
        {hasOverlay && (
          <div
            className="panel-backdrop"
            onClick={() => {
              if (isDrawerOverlay && showDrawer) setShowDrawer(false);
              else if (isSidebarOverlay && showSidebar) setShowSidebar(false);
            }}
          />
        )}

        {showSidebar && (
          <>
            <ChatSidebar width={effectiveSidebarW} isOverlay={isSidebarOverlay} />
            {!isSidebarOverlay && (
              <div className="resize-handle" onMouseDown={(e) => startResize('left', e)} title="Drag to resize sidebar" />
            )}
          </>
        )}

        <ChatView />

        {showDrawer && (
          <>
            {!isDrawerOverlay && (
              <div className="resize-handle" onMouseDown={(e) => startResize('right', e)} title="Drag to resize Assistant panel" />
            )}
            <AssistantDrawer width={effectiveDrawerW} isOverlay={isDrawerOverlay} />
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
  return (
    <AnddyProvider>
      {isHud ? <SpotlightHud /> : <AppShell />}
      <NewChatSetupModal />
    </AnddyProvider>
  );
};

export default App;
