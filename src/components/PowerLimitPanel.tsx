import { ButtonItem, Field, PanelSection, PanelSectionRow, SliderField } from '@decky/ui';
import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { PowerStatus, powerLimit } from '../backend/power';
import { selectCurrentGameDisplayName, selectCurrentGameId } from '../redux-modules/uiSlice';

export default function PowerLimitPanel() {
  const game = useSelector(selectCurrentGameId);
  const title = useSelector(selectCurrentGameDisplayName);
  return <Controls key={game} game={game} title={title} />;
}

function Controls({game, title}: {game: string; title: string}) {
  const [status, setStatus] = useState<PowerStatus>({});
  const [selected, setSelected] = useState(20);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const inGame = game !== 'default';
  const {min, max, watts, saved} = status;
  const run = async (action: 'status' | 'apply' | 'save' | 'remove') => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await powerLimit(action, game, selected);
      if (result.watts !== undefined && result.min !== undefined && result.max !== undefined) {
        setStatus(result);
        setSelected(Math.min(result.max, Math.max(result.min, Math.round(result.watts))));
      }
      setMessage(result.error || ({
        status: '', apply: 'Applied', save: 'Preset saved', remove: 'Preset removed'
      })[action]);
    } catch {
      setMessage('PowerStation could not be reached.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  useEffect(() => { void run('status'); }, []);
  const choose = (value: number) => { setSelected(Math.round(value)); setMessage(''); };
  return <PanelSection title="Power limit">
    <PanelSectionRow><Field label={inGame ? title : 'No game running'}>
      {watts !== undefined ? `${watts} W` : busy ? 'Reading…' : '—'}
    </Field></PanelSectionRow>
    {inGame && <PanelSectionRow><Field label="Game preset">
      {saved != null ? `${saved} W` : 'None'}
    </Field></PanelSectionRow>}
    {min !== undefined && max !== undefined && <>
      <PanelSectionRow><SliderField label={`TDP · ${selected} W`} value={selected}
        min={min} max={max} step={1} minimumDpadGranularity={1} validValues="range"
        disabled={busy} showValue={false} editableValue={false} onChange={choose} /></PanelSectionRow>
      {[15, 20, 25].filter(w => w >= min && w <= max).map(w =>
        <PanelSectionRow key={w}><ButtonItem layout="below" disabled={busy} onClick={() => choose(w)}>
          {selected === w ? '● ' : ''}{w === 15 ? 'Balanced' : w === 20 ? 'Performance' : 'Boost'} · {w} W
        </ButtonItem></PanelSectionRow>)}
      <PanelSectionRow><ButtonItem layout="below" disabled={busy} onClick={() => run('apply')}>
        Apply {selected} W now
      </ButtonItem></PanelSectionRow>
      {inGame && <PanelSectionRow><ButtonItem layout="below" disabled={busy} onClick={() => run('save')}>
        Save {selected} W for this game
      </ButtonItem></PanelSectionRow>}
      {saved != null && <PanelSectionRow><ButtonItem layout="below" disabled={busy} onClick={() => run('remove')}>
        Remove game preset
      </ButtonItem></PanelSectionRow>}
    </>}
    {message && <PanelSectionRow><Field label="Status">{message}</Field></PanelSectionRow>}
    {watts === undefined && !busy && <PanelSectionRow><ButtonItem layout="below" onClick={() => run('status')}>Retry</ButtonItem></PanelSectionRow>}
  </PanelSection>;
}
