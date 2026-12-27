import type { ChatSession } from '../../shared/types';

const DISALLOWED_CHAT_NAMES = new Set(['new chat', 'untitled', 'untitled chat']);

export function isLikelyHomeDirectory(folderPath?: string): boolean {
  const trimmed = (folderPath ?? '').trim();
  if (!trimmed) return true;
  if (/^[a-z]:\\users\\[^\\]+\\?$/i.test(trimmed)) return true;
  if (/^\/(?:Users|home)\/[^/]+\/?$/i.test(trimmed)) return true;
  return false;
}

export function isValidProjectChatName(name?: string): boolean {
  const clean = (name ?? '').trim();
  if (clean.length < 2 || clean.length > 80) return false;
  if (DISALLOWED_CHAT_NAMES.has(clean.toLowerCase())) return false;
  return true;
}

export function sanitizeSubfolderName(name: string): string {
  return (name ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .replace(/^[\s-]+|[\s-]+$/g, '')
    .slice(0, 64);
}

export function validateNewConversationSetup(input: {
  folder?: string;
  chatName?: string;
}): { ok: boolean; folderError?: string; nameError?: string } {
  let folderError: string | undefined;
  let nameError: string | undefined;

  const folder = (input.folder ?? '').trim();
  if (!folder) {
    folderError = 'একটি প্রজেক্ট ফোল্ডার সিলেক্ট করুন। (Please select a project folder.)';
  } else if (isLikelyHomeDirectory(folder)) {
    folderError =
      'Home folder সরাসরি ব্যবহার করা যাবে না — নির্দিষ্ট একটি প্রজেক্ট ফোল্ডার বেছে নিন। (Pick a dedicated project folder, not Home.)';
  }

  const chatName = (input.chatName ?? '').trim();
  if (!chatName) {
    nameError = 'প্রজেক্ট বা চ্যাটের একটি নাম দিন। (Please enter a project/chat name.)';
  } else if (!isValidProjectChatName(chatName)) {
    nameError =
      'কমপক্ষে ২ অক্ষরের অর্থপূর্ণ নাম দিন ("New Chat" নয়)। (Enter a meaningful name, min 2 chars.)';
  }

  return {
    ok: !folderError && !nameError,
    folderError,
    nameError,
  };
}

export function needsConversationSetup(params: {
  activeChat: ChatSession | null;
  workingDirectory?: string;
}): boolean {
  const { activeChat, workingDirectory } = params;
  if (!activeChat) return true;
  if ((activeChat.messages?.length ?? 0) > 0) return false;
  if (!activeChat.setupCompleted) return true;
  return !validateNewConversationSetup({
    folder: activeChat.projectFolder || workingDirectory,
    chatName: activeChat.title,
  }).ok;
}
