import { call } from '@decky/api';
import { PanelSectionRow } from '@decky/ui';
import { useEffect, useRef, useState } from 'react';

type Temperatures = { cpu: number | null; gpu: number | null };
const unavailable: Temperatures = { cpu: null, gpu: null };

function Reading({ label, value, accent }: { label: string; value: number | null; accent: string }) {
  return <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 6, flex: 1 }}>
    <span style={{ fontSize: 12, fontWeight: 600, color: accent }}>{label}</span>
    <span style={{ fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
      {value !== null && Number.isFinite(value) ? value.toFixed(1) : '—'}
      <span style={{ fontSize: 12, marginLeft: 2 }}>°C</span>
    </span>
  </div>;
}

export default function TemperatureReadout() {
  const row = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<Temperatures>(unavailable);

  useEffect(() => {
    // The quick-access menu can stay mounted in its own window while closed.
    const element = row.current;
    if (!element) return;
    const doc = element.ownerDocument;
    let disposed = false;
    let pending = false;
    let timer: number | undefined;

    const refresh = async () => {
      if (disposed || doc.hidden || pending) return;
      pending = true;
      const next = await call<[], Temperatures>('get_temperatures').catch(() => unavailable);
      pending = false;
      if (disposed || doc.hidden) return;
      setValues(next ?? unavailable);
      timer = window.setTimeout(refresh, 2000);
    };
    const onVisibilityChange = () => {
      window.clearTimeout(timer);
      setValues(unavailable);
      if (!doc.hidden) void refresh();
    };
    doc.addEventListener('visibilitychange', onVisibilityChange);
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return <PanelSectionRow>
    <div ref={row} role="group" aria-label="Temperatures" style={{
      display: 'flex', alignItems: 'center', width: '100%', padding: '9px 0',
      background: 'rgba(0, 0, 0, 0.22)', borderRadius: 4, color: '#fff'
    }}>
      <Reading label="CPU" value={values.cpu} accent="#72d8ff" />
      <div style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.2)' }} />
      <Reading label="GPU" value={values.gpu} accent="#8de5c5" />
    </div>
  </PanelSectionRow>;
}
