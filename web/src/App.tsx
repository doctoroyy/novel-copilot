import { Suspense } from 'react';
import { HashRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AIConfigProvider } from './contexts/AIConfigContext';
import { AuthProvider } from './contexts/AuthContext';
import { GenerationProvider } from './contexts/GenerationContext';
import { ServerEventsProvider } from './contexts/ServerEventsContext';
import { WebMCPProvider } from './components/WebMCPProvider';
import { ThemeProvider } from './contexts/ThemeContext';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { lazyWithRecovery } from './lib/chunkLoadRecovery';

const StudioShell = lazyWithRecovery('StudioShell', () => import('./components/studio/StudioShell'));

function RouteLoadingFallback() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center">
        <Loader2 className="h-8 w-8 mx-auto animate-spin mb-3 text-primary" />
        <p className="text-xs text-muted-foreground">正在加载总编指挥台…</p>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AIConfigProvider>
        <GenerationProvider>
          <ServerEventsProvider>
            <ThemeProvider>
              <WebMCPProvider />
              <Router>
                <AppErrorBoundary>
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <Routes>
                      <Route path="/" element={<StudioShell />} />
                      <Route path="/project/:projectId" element={<StudioShell />} />
                      <Route path="/project/:projectId/:tab" element={<StudioShell />} />
                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                </AppErrorBoundary>
              </Router>
            </ThemeProvider>
          </ServerEventsProvider>
        </GenerationProvider>
      </AIConfigProvider>
    </AuthProvider>
  );
}
