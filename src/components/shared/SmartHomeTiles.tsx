import { useState } from 'react';
import { Clapperboard, Lightbulb, Loader2, Lock, LockOpen, Minus, Plus, Power, Thermometer } from 'lucide-react';
import type { SmartHomeEntityDoc } from '../../types/schema';
import { canControlEntity, type Capabilities } from '../../lib/permissions';
import { triggerSmartHomeAction, type SmartHomeCommand } from '../../lib/smartHomeService';
import { callableErrorMessage } from '../../lib/kioskService';
import { useToast } from './feedback';

const ICONS = { light: Lightbulb, switch: Power, scene: Clapperboard, thermostat: Thermometer, lock: Lock } as const;

function stateLabel(e: SmartHomeEntityDoc): string {
  if (e.state === 'unavailable') return 'Unavailable';
  if (e.kind === 'scene') return 'Tap to run';
  if (e.kind === 'lock') return e.state === 'locked' ? 'Locked' : 'Unlocked';
  if (e.kind === 'thermostat') return e.numericValue !== undefined ? `${e.numericValue}${e.unit ?? '°C'}` : e.state === 'off' ? 'Off' : 'On';
  return e.state === 'on' ? 'On' : 'Off';
}

function isActive(e: SmartHomeEntityDoc): boolean {
  return e.state === 'on' || e.state === 'active' || e.state === 'unlocked';
}

export function SmartHomeTiles({
  entities,
  capabilities,
  propertyId,
  size = 'mobile',
  max,
}: {
  entities: SmartHomeEntityDoc[];
  capabilities: Capabilities;
  propertyId: string;
  size?: 'mobile' | 'wall';
  max?: number;
}) {
  const { showError, showToast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const wall = size === 'wall';
  const visible = entities.filter((e) => capabilities.controlSmartHome !== 'none' && canControlEntity(capabilities, e)).slice(0, max);

  async function run(e: SmartHomeEntityDoc, command: SmartHomeCommand, value?: number) {
    setBusy(e.id);
    try {
      await triggerSmartHomeAction(propertyId, e.id, command, value);
      if (e.kind === 'scene') showToast({ message: `${e.name} started` });
    } catch (err) {
      showError(callableErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (visible.length === 0) return null;
  return (
    <ul className={`grid gap-2 ${wall ? 'grid-cols-2' : 'grid-cols-2'}`} data-testid="smart-home-tiles">
      {visible.map((e) => {
        const Icon = e.kind === 'lock' && e.state === 'unlocked' ? LockOpen : ICONS[e.kind];
        const active = isActive(e);
        const unavailable = e.state === 'unavailable';
        const command: SmartHomeCommand = e.kind === 'scene' ? 'activate' : 'toggle';
        const temp = e.numericValue ?? 20;
        return (
          <li key={e.id}>
            <div
              className={`flex items-center gap-2 rounded-2xl ring-1 transition ${wall ? 'min-h-[72px] p-3' : 'min-h-[64px] p-3'} ${
                active ? 'bg-amber-400/15 ring-amber-400/60' : 'bg-slate-800/70 ring-slate-700/60'
              } ${unavailable ? 'opacity-50' : ''}`}
            >
              <button
                type="button"
                disabled={busy === e.id || unavailable}
                onClick={() => void run(e, command)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                aria-label={`${e.name}: ${stateLabel(e)}. ${e.kind === 'scene' ? 'Run' : 'Toggle'}`}
                data-testid="smart-home-tile"
              >
                {busy === e.id ? (
                  <Loader2 className={`${wall ? 'h-8 w-8' : 'h-6 w-6'} shrink-0 animate-spin text-slate-400`} aria-hidden />
                ) : (
                  <Icon className={`${wall ? 'h-8 w-8' : 'h-6 w-6'} shrink-0 ${active ? 'text-amber-300' : 'text-slate-400'}`} aria-hidden />
                )}
                <span className="min-w-0">
                  <span className={`block truncate font-medium ${wall ? 'text-lg' : 'text-sm'}`}>{e.name}</span>
                  <span className={`block truncate text-slate-400 ${wall ? 'text-sm' : 'text-xs'}`}>{stateLabel(e)}</span>
                </span>
              </button>
              {e.kind === 'thermostat' && !unavailable && (
                <span className="flex shrink-0 flex-col gap-1">
                  <button type="button" disabled={busy === e.id} onClick={() => void run(e, 'set_temperature', temp + 0.5)} className="rounded-lg bg-slate-900 p-1 ring-1 ring-slate-700" aria-label={`Warmer ${e.name}`}>
                    <Plus className="h-4 w-4" />
                  </button>
                  <button type="button" disabled={busy === e.id} onClick={() => void run(e, 'set_temperature', temp - 0.5)} className="rounded-lg bg-slate-900 p-1 ring-1 ring-slate-700" aria-label={`Cooler ${e.name}`}>
                    <Minus className="h-4 w-4" />
                  </button>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
