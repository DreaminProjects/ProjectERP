import { useMemo, useState } from 'react';
import { Check, Plus, Search, UserPlus, X } from 'lucide-react';
import { CustomSelect } from '../../components/controls';
import { apiFetch, errorMessage, errorMessageFromBody } from '../../lib/api-client';
import { FieldError } from '../../components/ui-states';

export interface PartyOption {
  id: string;
  party_type: 'supplier' | 'customer';
  name: string;
  phone: string;
  email: string;
  balance_npr: string;
}

export interface InlineNewParty {
  name: string;
  phone: string;
  email: string;
}

interface Props {
  accessToken: string;
  partyType: 'supplier' | 'customer';
  parties: PartyOption[];
  selectedPartyId: string;
  onSelectParty: (partyId: string) => void;
  onPartyCreated: (party: PartyOption) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  onInlineDraftChange?: (draft: InlineNewParty | null) => void;
  /** Inline validation wiring from the parent money form. */
  fieldId?: string;
  fieldError?: string;
  /** One searchable select + small create link/modal; details live on the party page. */
  compact?: boolean;
  /** Parent load failed: never claim no contacts exist. */
  unavailable?: boolean;
}

export function PartySelectorWithCreate({
  accessToken,
  partyType,
  parties,
  selectedPartyId,
  onSelectParty,
  onPartyCreated,
  allowEmpty = false,
  emptyLabel,
  onInlineDraftChange,
  fieldId,
  fieldError,
  compact = false,
  unavailable = false,
}: Props) {
  const [search, setSearch] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickPhone, setQuickPhone] = useState('');
  const [quickEmail, setQuickEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const label = partyType === 'supplier' ? 'Supplier' : 'Customer';

  const filteredParties = useMemo(() => {
    if (compact) return parties;
    const q = search.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter((party) =>
      `${party.name} ${party.phone} ${party.email}`.toLowerCase().includes(q),
    );
  }, [compact, parties, search]);

  function openQuickCreate(prefillName = ''): void {
    setError('');
    setQuickOpen(true);
    const nextName = prefillName.trim() || quickName;
    setQuickName(nextName);
    if (onInlineDraftChange) {
      onInlineDraftChange(nextName ? { name: nextName, phone: quickPhone, email: quickEmail } : null);
    }
  }

  function closeQuickCreate(): void {
    setQuickOpen(false);
    setError('');
    setQuickName('');
    setQuickPhone('');
    setQuickEmail('');
    onInlineDraftChange?.(null);
  }

  function updateDraft(name: string, phone: string, email: string): void {
    setQuickName(name);
    setQuickPhone(phone);
    setQuickEmail(email);
    onInlineDraftChange?.(name.trim() ? { name: name.trim(), phone: phone.trim(), email: email.trim() } : null);
  }

  async function saveQuickParty(): Promise<void> {
    if (!quickName.trim()) {
      setError(`Enter the ${partyType} name first.`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await apiFetch('/api/v1/inventory/parties', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          type: partyType,
          name: quickName.trim(),
          phone: quickPhone.trim(),
          email: quickEmail.trim(),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(errorMessageFromBody(result, `Could not save ${partyType}.`));
      }
      if (typeof result !== 'object' || result === null || !('party' in result)) {
        throw new Error('Invalid contact response.');
      }
      const created = result.party as PartyOption;
      onPartyCreated(created);
      onSelectParty(created.id);
      setSearch('');
      closeQuickCreate();
    } catch (err) {
      setError(errorMessage(err, `Could not save ${partyType}.`));
    } finally {
      setSaving(false);
    }
  }

  const noContactsFound = parties.length === 0 || filteredParties.length === 0;

  return (
    <div className={`party-picker-block${compact ? ' party-picker-compact' : ''}`}>
      <div className="party-picker-row">
        <div className="party-select-group">
          <label className="party-select-label">
            {label}
            <CustomSelect
              searchable={compact}
              placeholder={compact ? `Search ${partyType} name or phone` : undefined}
              id={fieldId}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError && fieldId ? `${fieldId}-error` : undefined}
              required={!allowEmpty && !(quickOpen && quickName.trim().length > 0)}
              value={selectedPartyId}
              onChange={(event) => onSelectParty(event.target.value)}
            >
              <option value="">{emptyLabel ?? `Select ${partyType}`}</option>
              {filteredParties.map((party) => (
                <option key={party.id} value={party.id}>
                  {party.name}
                  {party.phone ? ` · ${party.phone}` : ''}
                  {!compact && party.email ? ` · ${party.email}` : ''}
                  {!compact ? ` · Due NPR ${party.balance_npr}` : ''}
                </option>
              ))}
            </CustomSelect>
          </label>
          {fieldError && fieldId && <FieldError id={`${fieldId}-error`}>{fieldError}</FieldError>}
          <button
            type="button"
            className={compact ? 'party-create-link' : 'secondary-action party-create-trigger'}
            aria-expanded={quickOpen}
            aria-label={compact ? `New ${partyType}` : quickOpen ? `Close ${partyType} form` : `Create new ${partyType}`}
            onClick={() => (quickOpen ? closeQuickCreate() : openQuickCreate(search))}
          >
            {compact ? <Plus size={14} /> : quickOpen ? <X size={14} /> : <UserPlus size={14} />}
            {compact ? `New ${partyType}` : quickOpen ? `Close ${partyType} form` : `Create new ${partyType}`}
          </button>
        </div>

        {!compact && <label className="party-search-label">
          Find {partyType}
          <div className="party-search-wrap">
            <Search size={14} />
            <input
              type="search"
              aria-label={`Filter ${partyType} contacts`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${partyType} name or phone`}
            />
          </div>
        </label>}
      </div>

      {unavailable && parties.length === 0 && !quickOpen && (
        <div className="party-empty-banner" role="status">
          <span>{label} contacts could not be loaded. Use Try again above.</span>
        </div>
      )}
      {!unavailable && noContactsFound && !quickOpen && (
        <div className="party-empty-banner" role="status">
          <span>
            {parties.length === 0
              ? `No ${partyType} contacts saved yet.`
              : `No ${partyType} contacts found matching "${search}".`}
          </span>
        </div>
      )}

      {quickOpen && (
        <div
          className={compact ? 'party-modal-backdrop' : undefined}
          onClick={compact ? closeQuickCreate : undefined}
        >
        <div
          className="party-quick-drawer"
          role={compact ? 'dialog' : undefined}
          aria-modal={compact || undefined}
          aria-label={`Quick create ${partyType}`}
          onClick={compact ? (event) => event.stopPropagation() : undefined}
        >
          <div className="party-quick-drawer-head">
            <span className="party-quick-title">
              <UserPlus size={15} />
              <strong>New {partyType} contact</strong>
            </span>
            <button
              type="button"
              className="row-action"
              aria-label={`Close quick ${partyType} form`}
              onClick={closeQuickCreate}
            >
              <X size={14} />
            </button>
          </div>
          {error && <div className="live-form-message error" role="alert">{error}</div>}
          <div className="party-quick-grid">
            <label>
              {label} name
              <input
                maxLength={160}
                value={quickName}
                onChange={(event) => updateDraft(event.target.value, quickPhone, quickEmail)}
                placeholder={`Enter ${partyType} name`}
              />
            </label>
            <label>
              Contact phone
              <input
                maxLength={40}
                value={quickPhone}
                onChange={(event) => updateDraft(quickName, event.target.value, quickEmail)}
                placeholder="98XXXXXXXX"
              />
            </label>
            <label>
              Contact email
              <input
                type="email"
                maxLength={254}
                value={quickEmail}
                onChange={(event) => updateDraft(quickName, quickPhone, event.target.value)}
                placeholder="contact@business.com"
              />
            </label>
          </div>
          <div className="party-quick-actions">
            <button
              type="button"
              className="secondary-action"
              disabled={saving}
              onClick={() => void saveQuickParty()}
            >
              <Check size={14} />
              {saving ? 'Saving…' : `Save & select ${partyType}`}
            </button>
            <small>
              {onInlineDraftChange
                ? 'Or leave filled to save automatically with this record.'
                : 'Saves directly to your workspace contacts.'}
            </small>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
