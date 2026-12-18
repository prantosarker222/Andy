import React from 'react';
import { AssistantDrawer } from './components/AssistantDrawer';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { PreviewModals } from './components/PreviewModals';
import { SettingsModal } from './components/SettingsModal';
import { TitleBar } from './components/TitleBar';
import { AnddyProvider, useAnddyStore } from './state/useAnddyStore';

const AppShell: React.FC = () => {
  const { showSidebar } = useAnddyStore();
  return (
    <div className="anddy-shell">
      <TitleBar />
      <div className="anddy-body">
        {showSidebar && <ChatSidebar />}
        <ChatView />
        <AssistantDrawer />
      </div>
      <SettingsModal />
      <CommandPalette />
      <PreviewModals />
    </div>
  );
};

export const App: React.FC = () => (
  <AnddyProvider>
    <AppShell />
  </AnddyProvider>
);

export default App;
