import { IconExternal, IconKey } from "../icons";
import { useT } from "../i18n/shared";
import { Trans } from "../i18n/provider";
import { Select } from "../ui";
import type { CatalogPreset } from "./provider-catalog/provider-presets";
import type { ProviderPayloadForm } from "../provider-payload";
import { AddProviderField } from "./add-provider-modal-field";
import { baseUrlForChoice } from "../base-url-choice";
import { canConfigureResponsesReasoningReplay } from "../responses-reasoning-replay";
import { ResponsesReasoningReplayControl } from "./responses-reasoning-replay-control";
import { isSubscriptionCliProvider, SUBSCRIPTION_CLI_API_KEY_ALTERNATIVE } from "../provider-workspace/subscription-cli";

const FORM_ADAPTERS = ["openai-responses", "openai-chat", "anthropic", "google", "azure-openai", "cursor"];

/** The preset's own adapter stays selectable; otherwise the select shows the first option instead. */
function adapterOptions(current: string): string[] {
  return current && !FORM_ADAPTERS.includes(current) ? [current, ...FORM_ADAPTERS] : FORM_ADAPTERS;
}

export function AddProviderFormPane({
  preset,
  form,
  endpointChoice,
  error,
  saving,
  dup,
  isCustom,
  isLocal,
  isReservedForward,
  presetDescription,
  onFormChange,
  onEndpointChoiceChange,
  onSubmit,
  onUseOauthLogin,
  onBack,
}: {
  preset: CatalogPreset;
  form: ProviderPayloadForm;
  endpointChoice: string;
  error: string;
  saving: boolean;
  dup: boolean;
  isCustom: boolean;
  isLocal: boolean;
  isReservedForward: boolean;
  presetDescription: (candidate: CatalogPreset) => string | undefined;
  onFormChange: (next: ProviderPayloadForm) => void;
  onEndpointChoiceChange: (choiceId: string) => void;
  onSubmit: () => void;
  onUseOauthLogin: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const subscriptionCli = isSubscriptionCliProvider(form);

  const updateSshTunnel = (patch: Partial<ProviderPayloadForm["sshTunnel"]>) => {
    const current = form.sshTunnel ?? { user: "", host: "" };
    onFormChange({ ...form, sshTunnel: { ...current, ...patch } as ProviderPayloadForm["sshTunnel"] });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {!isReservedForward && !isCustom && !isLocal && !preset.keyOptional && preset.note && (
        <details className="setup-guide">
          <summary>{t("modal.setupGuide")}</summary>
          <ol className="text-label leading-relaxed" style={{ margin: "8px 0 0", paddingLeft: 18, color: "var(--muted)" }}>
            <li>
              {t("modal.setupStep1Prefix")}{" "}
              <a href={preset.dashboardUrl} target="_blank" rel="noreferrer">
                {t("modal.setupDashboardLink", { label: preset.label })}
              </a>{" "}
              {t("modal.setupStep1Suffix")}
            </li>
            <li>{t("modal.setupStep2")}</li>
            <li>{t("modal.setupStep3")}</li>
          </ol>
          {preset.note && <div className="text-label" style={{ color: "var(--muted)", marginTop: 6, fontStyle: "italic" }}>{preset.note}</div>}
          {/\{[^}]*\}/.test(form.baseUrl) && (<div className="text-label" style={{ color: "var(--amber)", marginTop: 6 }}>{t("modal.baseUrlPlaceholderHint")}</div>)}
        </details>
      )}
      <AddProviderField label={t("modal.providerName")}>
        <input className="input" value={form.name} readOnly={isReservedForward} onChange={e => onFormChange({ ...form, name: e.target.value })} placeholder={t("modal.namePlaceholder")} />
      </AddProviderField>
      {dup && <div className="text-label" style={{ color: "var(--amber)" }}>{t("modal.duplicateWarn", { name: form.name.trim() })}</div>}
      {!isReservedForward && <>
        <AddProviderField label={t("modal.adapter")}>
          <Select fullWidth label={t("modal.adapter")} value={form.adapter}
            onChange={adapter => onFormChange({ ...form, adapter })}
            options={adapterOptions(form.adapter).map(a => ({ value: a, label: a }))} />
        </AddProviderField>
        {preset.id === "codearts" ? null : preset.baseUrlChoices && preset.baseUrlChoices.length > 0 ? (
          <>
            <AddProviderField label={t("modal.endpoint")}>
              <Select
                fullWidth
                label={t("modal.endpoint")}
                value={endpointChoice}
                onChange={id => {
                  onEndpointChoiceChange(id);
                  onFormChange({
                    ...form,
                    baseUrl: baseUrlForChoice(preset.baseUrlChoices, id, form.baseUrl),
                  });
                }}
                options={preset.baseUrlChoices.map(c => ({
                  value: c.id,
                  label: c.id === "token-plan" ? t("modal.endpoint.tokenPlan")
                    : c.id === "payg" ? t("modal.endpoint.payAsYouGo")
                    : c.id === "custom" ? t("modal.endpoint.custom")
                    : c.label,
                }))}
              />
            </AddProviderField>
            {endpointChoice === "custom" && (
              <AddProviderField label={t("modal.baseUrl")}>
                <input
                  className="input"
                  value={form.baseUrl}
                  onChange={e => onFormChange({ ...form, baseUrl: e.target.value })}
                  placeholder={t("modal.baseUrlPlaceholder")}
                />
              </AddProviderField>
            )}
          </>
        ) : (
          <AddProviderField label={t("modal.baseUrl")}>
            <input className="input" value={form.baseUrl} onChange={e => onFormChange({ ...form, baseUrl: e.target.value })} placeholder={t("modal.baseUrlPlaceholder")} />
          </AddProviderField>
        )}
        {!isReservedForward && (
          <label className="modal-field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={form?.allowPrivateNetwork ?? false} onChange={e => onFormChange({ ...form, allowPrivateNetwork: e.target.checked })} />
            <span className="muted text-control">{t("modal.allowPrivateNetwork")}</span>
          </label>
        )}
        {!isReservedForward && (form?.allowPrivateNetwork ?? false) && (
          <p className="muted text-hint">{t("modal.allowPrivateNetworkHint")}</p>
        )}
      </>}
      {isCustom && (
        <fieldset style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: "12px 16px", marginTop: 8, background: "var(--panel)", color: "var(--foreground)" }}>
          <legend style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--muted)", padding: "0 6px" }}>{t("modal.sshTunnel.title")}</legend>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
            <AddProviderField label={t("modal.sshTunnel.user")}>
              <input className="input" value={form.sshTunnel?.user ?? ""} onChange={e => updateSshTunnel({ user: e.target.value })} placeholder={t("modal.sshTunnel.userPlaceholder")} />
            </AddProviderField>
            <AddProviderField label={t("modal.sshTunnel.host")}>
              <input className="input" value={form.sshTunnel?.host ?? ""} onChange={e => updateSshTunnel({ host: e.target.value })} placeholder={t("modal.sshTunnel.hostPlaceholder")} />
            </AddProviderField>
            <AddProviderField label={t("modal.sshTunnel.port")}>
              <input className="input" type="number" value={String(form.sshTunnel?.port ?? "")} onChange={e => {
                const v = e.target.value.trim();
                updateSshTunnel({ port: v ? Number(v) : undefined });
              }} placeholder="22" />
            </AddProviderField>
            <p className="muted text-hint">{t("modal.sshTunnel.hint")}</p>
          </div>
        </fieldset>
      )}
      {isCustom && canConfigureResponsesReasoningReplay(form) && (
        <ResponsesReasoningReplayControl checked={form.preserveResponsesReasoningContent === true}
          onChange={checked => onFormChange({ ...form, preserveResponsesReasoningContent: checked })} />
      )}
      {form.authMode === "forward" ? (
        <div className="text-label" style={{ color: "var(--green)", background: "var(--green-soft)", border: "1px solid var(--green)", borderRadius: "var(--radius-sm)", padding: "8px 10px" }}>
          {presetDescription(preset)}
        </div>
      ) : form.authMode === "local" ? (
        <div className="text-label leading-relaxed" style={{ color: "var(--amber)", background: "var(--amber-soft)", border: "1px solid var(--amber)", borderRadius: "var(--radius-sm)", padding: "8px 10px" }}>
          {t("modal.localHint")}
        </div>
      ) : subscriptionCli ? (
        // Replaces both the key field and the green free box: this row bills a subscription
        // through the signed-in CLI, and a key typed here would never be read.
        <div role="note" data-subscription-cli-warning="" className="text-label leading-relaxed" style={{ color: "var(--amber)", background: "var(--amber-soft)", border: "1px solid var(--amber)", borderRadius: "var(--radius-sm)", padding: "10px 12px" }}>
          <strong>{t("modal.subscriptionCliTitle")}</strong>
          <div style={{ marginTop: 4 }}>
            <Trans k="modal.subscriptionCliWarning" cmd="claude -p" vars={{ apiProvider: SUBSCRIPTION_CLI_API_KEY_ALTERNATIVE }} />
          </div>
        </div>
      ) : preset.keyOptional ? (
        <div className="text-label leading-relaxed" style={{ color: "var(--green)", background: "var(--green-soft)", border: "1px solid var(--green)", borderRadius: "var(--radius-sm)", padding: "10px 12px" }}>
          <strong>{t("modal.freeTierTitle")}</strong> — {preset.note ?? t("modal.freeTierDefault")}
        </div>
      ) : (
        <>
          {preset.dashboardUrl && (
            <a className="text-label" href={preset.dashboardUrl} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <IconKey style={{ width: 14, height: 14 }} />{t("modal.getApiKey", { label: preset.label })}<IconExternal style={{ width: 13, height: 13 }} />
            </a>
          )}
          <AddProviderField label={form.adapter === "codearts" ? t("modal.codeartsAK") : t("modal.apiKey")}>
            <input className="input" type="password" autoComplete="off" value={form.apiKey} onChange={e => onFormChange({ ...form, apiKey: e.target.value })} placeholder={form.adapter === "codearts" ? t("modal.codeartsAKPlaceholder") : t("modal.apiKeyPlaceholder")} />
          </AddProviderField>
          {form.adapter === "codearts" && <>
            <AddProviderField label={t("modal.codeartsSK")}>
              <input className="input" type="password" autoComplete="new-password" value={form.codeartsSecretKey ?? ""} onChange={e => onFormChange({ ...form, codeartsSecretKey: e.target.value })} />
            </AddProviderField>
            <AddProviderField label={t("modal.codeartsProjectId")}>
              <input className="input" autoComplete="off" value={form.codeartsProjectId ?? ""} onChange={e => onFormChange({ ...form, codeartsProjectId: e.target.value })} />
            </AddProviderField>
          </>}
          {form.adapter === "anthropic" && form.authMode === "key" && (
            <AddProviderField label={t("modal.apiKeyTransport")}>
              <Select
                fullWidth
                label={t("modal.apiKeyTransport")}
                value={form.apiKeyTransport ?? "x-api-key"}
                onChange={value => onFormChange({ ...form, apiKeyTransport: value === "bearer" ? "bearer" : undefined })}
                options={[
                  { value: "x-api-key", label: t("modal.apiKeyTransportNative") },
                  { value: "bearer", label: t("modal.apiKeyTransportBearer") },
                ]}
              />
            </AddProviderField>
          )}
        </>
      )}
      {preset.id === "google-vertex" && form.adapter === "google" && <>
        <p className="muted text-hint" style={{ margin: 0 }}>{t("modal.vertexAdcHint")}</p>
        <p className="muted text-hint" style={{ margin: 0 }}>{t("modal.vertexStaticHint")}</p>
        <AddProviderField label={t("modal.vertexProject")}>
          <input className="input" value={form.project ?? ""} onChange={e => onFormChange({ ...form, project: e.target.value })} />
        </AddProviderField>
        <AddProviderField label={t("modal.vertexLocation")}>
          <input className="input" aria-label={t("modal.vertexLocation")} value={form.location ?? ""} onChange={e => onFormChange({ ...form, location: e.target.value })} placeholder="us-central1" />
        </AddProviderField>
      </>}
      {!isReservedForward && <AddProviderField label={t("modal.defaultModel")}>
        <input className="input" value={form.defaultModel} onChange={e => onFormChange({ ...form, defaultModel: e.target.value })} placeholder={t("modal.defaultModelPlaceholder")} />
      </AddProviderField>}
      {error && <div className="text-control" role="alert" style={{ color: "var(--red)" }}>{error}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 4, alignItems: "center" }}>
        <button type="button" className="btn btn-primary" onClick={onSubmit} disabled={saving}>{saving ? t("modal.adding") : t("modal.add")}</button>
        {preset.auth === "oauth" && <button type="button" className="link-btn" onClick={onUseOauthLogin}>{t("modal.useOauthLogin")}</button>}
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-ghost" onClick={onBack}>{t("modal.back")}</button>
      </div>
    </div>
  );
}
