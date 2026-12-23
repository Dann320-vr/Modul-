import { useMemo } from 'react';
import { PhoneRemoteView } from './components/PhoneRemoteView';
import { parseRemoteLaunchParams } from './remote/remoteNavigation';

export default function App() {
  const initialLaunch = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseRemoteLaunchParams(window.location.pathname, window.location.search)
        : { isRemoteMode: true, initialPin: '' },
    []
  );

  return <PhoneRemoteView initialPin={initialLaunch.initialPin} />;
}
