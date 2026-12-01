import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, LogOut, Plus, Share2 } from 'lucide-react';
import WallTabletSettings from '../../components/mobile/WallTabletSettings';
import SmartHomeSettings from '../../components/mobile/SmartHomeSettings';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { fireAndReport, removeMember, setDeviceIdentifier, setMemberRole, updateMyProfile } from '../../lib/householdActions';
import type { MemberRole } from '../../types/schema';
import { Avatar, inputClass, primaryButtonClass, secondaryButtonClass } from '../../components/shared/ui';
import { useToast } from '../../components/shared/feedback';

const MODE_LABEL = { couple: 'Couple', family: 'Family', housemates: 'Housemates' } as const;
const ROLE_LABEL: Record<MemberRole, string> = { admin: 'Admin', member: 'Member', guest: 'Guest' };

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">{title}</h2>
      {children}
    </section>
  );
}

export default function MobileSettings() {
  const { property, members, me, capabilities, memberships, activePropertyId, setActivePropertyId } = useProperty();
  const { signOut, user } = useAuth();
  const { showError, showToast } = useToast();
  const [displayName, setDisplayName] = useState(me?.displayName ?? '');
  const [nickname, setNickname] = useState(me?.nickname ?? '');
  const [deviceId, setDeviceId] = useState(me?.presence.deviceIdentifier ?? '');
  const [copied, setCopied] = useState(false);

  if (!property || !me || !capabilities || !activePropertyId || !user) return null;
  const pid = activePropertyId;
  const canShare = typeof navigator.share === 'function';
  const inviteLink = `${window.location.origin}/onboarding?code=${property.inviteCode}`;

  function saveProfile(e: FormEvent) {
    e.preventDefault();
    fireAndReport(updateMyProfile(db, pid, me!.uid, { displayName, nickname }), showError, 'Couldn’t save your profile.');
    if (deviceId.trim().toLowerCase() !== (me!.presence.deviceIdentifier ?? '')) {
      fireAndReport(setDeviceIdentifier(db, pid, me!.uid, deviceId), showError, 'Couldn’t save your device id.');
    }
    showToast({ message: 'Profile saved' });
  }

  async function share() {
    const text = `Join ${property!.name} on Anchor with code ${property!.inviteCode}`;
    try {
      if (canShare) await navigator.share({ title: 'Join on Anchor', text, url: inviteLink });
      else {
        await navigator.clipboard.writeText(`${text}: ${inviteLink}`);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      /* share sheet dismissed */
    }
  }

  return (
    <div className="space-y-5">
      <Card title="You">
        <form className="space-y-3" onSubmit={saveProfile}>
          <div className="flex items-center gap-3">
            <Avatar member={{ ...me, displayName: displayName || me.displayName, nickname }} size={48} />
            <div className="min-w-0 flex-1 text-sm text-slate-400">
              {ROLE_LABEL[me.role]} · {user.email ?? 'signed in'}
            </div>
          </div>
          <input className={inputClass} value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} required aria-label="Display name" placeholder="Display name" />
          <input className={inputClass} value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} aria-label="Short name for the wall tablet" placeholder="Short name for the wall tablet" />
          <input
            className={`${inputClass} text-sm`}
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            maxLength={128}
            autoCapitalize="none"
            spellCheck={false}
            aria-label="Phone Wi-Fi id for automatic home/away"
            placeholder="Optional: phone MAC or device_tracker id"
          />
          <p className="text-xs text-slate-500">Lets your router or Home Assistant mark you home/away automatically. Manual changes always win for 15 minutes.</p>
          <button type="submit" className={primaryButtonClass}>Save profile</button>
        </form>
      </Card>

      <Card title={`${MODE_LABEL[property.mode]} household`}>
        <p className="text-lg font-semibold">{property.name}</p>
        <p className="text-sm text-slate-400">{property.currency} · {property.timezone}</p>
        {capabilities.manageProperty && (
          <div className="space-y-2 pt-2">
            <p className="text-sm text-slate-400">Invite code — new people enter it after signing in:</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-xl bg-slate-950 py-3 text-center font-mono text-2xl tracking-[0.3em] text-amber-300 ring-1 ring-slate-800" data-testid="invite-code">
                {property.inviteCode}
              </code>
              <button type="button" onClick={() => void share()} className="rounded-xl bg-slate-800 p-3.5 ring-1 ring-slate-700" aria-label="Share invite">
                {copied ? <Check className="h-5 w-5 text-emerald-400" /> : canShare ? <Share2 className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
              </button>
            </div>
          </div>
        )}
      </Card>

      <Card title={`Members · ${members.length}`}>
        <ul className="space-y-3">
          {members.map((m) => (
            <li key={m.uid} className="flex items-center gap-3">
              <Avatar member={m} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{m.displayName}{m.uid === me.uid && <span className="text-slate-500"> (you)</span>}</p>
                {!(capabilities.manageProperty && m.uid !== me.uid) && <p className="text-xs text-slate-500">{ROLE_LABEL[m.role]}</p>}
              </div>
              {capabilities.manageProperty && m.uid !== me.uid && (
                <>
                  <select
                    aria-label={`Role for ${m.displayName}`}
                    value={m.role}
                    onChange={(e) => fireAndReport(setMemberRole(db, pid, property.mode, m.uid, e.target.value as MemberRole), showError, 'Couldn’t change role.')}
                    className="rounded-lg bg-slate-800 px-2 py-1.5 text-sm ring-1 ring-slate-700"
                  >
                    {(['admin', 'member', 'guest'] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                  <button
                    type="button"
                    className="rounded-lg px-2 py-1.5 text-sm text-red-300 hover:bg-red-500/10"
                    onClick={() => {
                      if (confirm(`Remove ${m.displayName} from ${property.name}?`)) fireAndReport(removeMember(db, pid, m.uid), showError, 'Couldn’t remove member.');
                    }}
                  >
                    Remove
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        {capabilities.manageProperty && <p className="text-xs text-slate-500">Changing a role resets that person’s permissions to the {MODE_LABEL[property.mode].toLowerCase()} defaults.</p>}
      </Card>

      {capabilities.manageProperty && <WallTabletSettings />}
      {capabilities.manageProperty && <SmartHomeSettings />}

      {memberships.length > 1 && (
        <Card title="Switch household">
          <div className="flex flex-wrap gap-2">
            {memberships.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setActivePropertyId(id)}
                className={`rounded-full px-3 py-1.5 text-sm ring-1 ${id === pid ? 'bg-amber-400/10 ring-amber-400' : 'bg-slate-800 ring-slate-700'}`}
              >
                {id === pid ? property.name : `Household ${memberships.indexOf(id) + 1}`}
              </button>
            ))}
          </div>
        </Card>
      )}

      <div className="space-y-2">
        <Link to="/onboarding" className={secondaryButtonClass}>
          <Plus className="h-5 w-5" aria-hidden /> Create or join another household
        </Link>
        <button type="button" onClick={() => void signOut()} className={secondaryButtonClass}>
          <LogOut className="h-5 w-5" aria-hidden /> Sign out
        </button>
      </div>
    </div>
  );
}
