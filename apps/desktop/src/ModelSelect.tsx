import { useEffect, useState } from "react";
import { api, errorMessage, isIpcError, type ModelInfo, type ProviderKind } from "@/ipc";

// One request per provider login per page load; the list rarely changes while the app is open.
const cache = new Map<string, Promise<ModelInfo[]>>();
function loadModels(provider: ProviderKind, accountId: string | null) {
  // Claude's list comes from the API key, not the account, so all Claude accounts share it.
  const key = provider === "claudeCode" ? provider : `${provider}:${accountId ?? ""}`;
  let request = cache.get(key);
  if (!request) {
    request = api.listModels(provider, accountId);
    cache.set(key, request);
    request.catch(() => cache.delete(key));
  }
  return request;
}

type State = { key: string; models?: ModelInfo[]; error?: string };

/** Model picker filled from the provider. Falls back to free text when the list is unavailable. */
export function ModelSelect({ provider, accountId, value, onChange, defaultLabel, className, ariaLabel }: {
  provider: ProviderKind;
  accountId: string | null;
  value: string;
  onChange: (model: string) => void;
  defaultLabel: string;
  className: string;
  ariaLabel?: string;
}) {
  const key = `${provider}:${accountId ?? ""}`;
  const [state, setState] = useState<State>({ key });
  useEffect(() => {
    let active = true;
    loadModels(provider, accountId).then(
      (models) => { if (active) setState({ key, models }); },
      (error) => {
        if (!active) return;
        const hint = isIpcError(error) && error.code === "NO_API_KEY"
          ? "Save an Anthropic API key (Settings → Accounts → API credentials) to load Claude models."
          : `Model list unavailable: ${errorMessage(error)}`;
        setState({ key, error: hint });
      },
    );
    return () => { active = false; };
  }, [provider, accountId, key]);
  const current = state.key === key ? state : { key };

  if (current.error) {
    return (
      <span className="flex min-w-0 flex-col gap-0.5">
        {/* Commits on blur/Enter so an account default is not saved on every keystroke. */}
        <input key={value} aria-label={ariaLabel} className={className} defaultValue={value} maxLength={64}
          placeholder={defaultLabel} title={current.error}
          onBlur={(e) => { if (e.target.value.trim() !== value) onChange(e.target.value.trim()); }}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        <span className="text-xs font-normal text-muted-foreground">{current.error}</span>
      </span>
    );
  }
  const models = current.models ?? [];
  return (
    <select aria-label={ariaLabel} className={className} value={value} disabled={!current.models}
      onChange={(e) => onChange(e.target.value)}>
      <option value="">{current.models ? defaultLabel : "Loading models…"}</option>
      {value && !models.some((model) => model.id === value) && <option value={value}>{value}</option>}
      {models.map((model) => (
        <option key={model.id} value={model.id}>
          {model.displayName === model.id ? model.id : `${model.displayName} (${model.id})`}{model.isDefault ? " · default" : ""}
        </option>
      ))}
    </select>
  );
}
