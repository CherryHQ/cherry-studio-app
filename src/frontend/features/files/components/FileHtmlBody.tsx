import { SandboxedHtmlSurface } from '@/frontend/components/FullscreenContent';

export function FileHtmlBody({ html, onFailure }: { html: string; onFailure: () => void }) {
  return <SandboxedHtmlSurface html={html} onFailure={onFailure} />;
}
