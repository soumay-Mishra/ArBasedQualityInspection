import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { HomeScreen } from './screens/HomeScreen';
import { SessionScreen } from './screens/session/SessionScreen';
import { StudioScreen } from './screens/StudioScreen';
import { ReportViewer } from './screens/ReportViewer';
import { ScreenCalibration } from './screens/ScreenCalibration';
import { Screen3_CADLibrary } from './screens/Screen3_CADLibrary';

/**
 * Inspection app (Twyn View parity): Home -> Session -> Leave -> Report, plus Twin Studio, camera calibration
 * and the drawing-conformance view of the twin. Hash routes allow reload / resume:
 *   #/  #/session/<uid>  #/studio/<uid>  #/report/<uid>  #/calibration  #/twin
 */
type Route = { name: 'home' } | { name: 'session' | 'studio' | 'report'; uid: string } | { name: 'calibration' } | { name: 'twin' };

function parse(hash: string): Route {
  const [, name, uid] = hash.replace(/^#/, '').split('/');
  if ((name === 'session' || name === 'studio' || name === 'report') && uid) return { name, uid };
  if (name === 'calibration' || name === 'twin') return { name };
  return { name: 'home' };
}

function go(r: Route) {
  window.location.hash = r.name === 'home' ? '#/' : 'uid' in r ? `#/${r.name}/${r.uid}` : `#/${r.name}`;
}

const Back: React.FC<{ onBack: () => void; children: React.ReactNode }> = ({ onBack, children }) => (
  <div className="min-h-screen bg-industrial-bg">
    <div className="px-4 pt-3"><button onClick={onBack} className="text-sm flex items-center gap-1 text-industrial-accent"><ArrowLeft className="w-4 h-4" />Home</button></div>
    {children}
  </div>
);

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const home = () => go({ name: 'home' });

  switch (route.name) {
    case 'session':
      return <SessionScreen key={route.uid} sessionUid={route.uid} onHome={home} onOpenReport={(uid) => go({ name: 'report', uid })} />;
    case 'studio':
      return <StudioScreen projectUid={route.uid} onBack={home} />;
    case 'report':
      return <ReportViewer sessionUid={route.uid} onClose={home} />;
    case 'calibration':
      return <Back onBack={home}><ScreenCalibration onDone={home} /></Back>;
    case 'twin':
      return <Back onBack={home}><Screen3_CADLibrary onStartInspection={home} /></Back>;
    default:
      return (
        <HomeScreen
          onStartSession={(uid) => go({ name: 'session', uid })}
          onOpenReport={(uid) => go({ name: 'report', uid })}
          onOpenStudio={(uid) => go({ name: 'studio', uid })}
          onOpenCalibration={() => go({ name: 'calibration' })}
          onOpenTwin={() => go({ name: 'twin' })}
        />
      );
  }
};

export default App;
