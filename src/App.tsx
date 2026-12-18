import React from 'react';
import { AssistantDrawer } from './components/AssistantDrawer';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { PreviewModals } from './components/PreviewModals';
import { SettingsModal } from './components/SettingsModal';
import { TitleBar } from './components/TitleBar';
import { AnddyProvider } from './state/useAnddyStore';

export const App: React.FC = () => (
  <AnddyProvider>
    <div className="anddy-shell">
      <TitleBar />
      <div className="anddy-body">
        <ChatSidebar />
        <ChatView />
        <AssistantDrawer />
      </div>
      <SettingsModal />
      <CommandPalette />
      <PreviewModals />
    </div>
  </AnddyProvider>
);

export default App;
