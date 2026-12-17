"use client";

import { useState } from "react";

import { Button, Field, Input, Select, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { Card, SectionHeading, Table, Td, Th } from "~/app/_components/ui";
import { formatDate, formatMoney } from "~/lib/format";
import { bandFill, bandLabels, bandStyles, impactLabels, likelihoodLabels, riskBand, riskCategories, riskLessons } from "~/lib/risks";
import type { RegisterRisk, RiskAnalysis } from "~/server/risks";
import { api } from "~/trpc/react";

/**
 * The President's Briefing › Risks (doc §2.16, the president 2026-12-17): the risk register on a
 * 5×5 heat map, what losing a client, losing a hotel or an event being cancelled would cost us,
 * and what the law and past events (Qatar 2022, COVID) teach.
 */

const usd = (cents: number) => formatMoney(cents, "USD");
const pct = (share: number) => `${Math.round(share * 100)}%`;
const statusLabels = { OPEN: "Open", WATCH: "Watching", CLOSED: "Closed" } as const;

const BandBadge = ({ likelihood, impact }: { likelihood: number; impact: number }) => {
  const band = riskBand(likelihood * impact);
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap ${bandStyles[band]}`}>
      {likelihood * impact} · {bandLabels[band]}
    </span>
  );
};

const residualOf = (risk: RegisterRisk) => ({ likelihood: risk.residualLikelihood ?? risk.likelihood, impact: risk.residualImpact ?? risk.impact });

export function RisksTab() {
  const risks = api.briefing.risks.useQuery(undefined, { refetchOnWindowFocus: false });
  if (risks.isLoading) return <p className="text-ink-500 text-sm">Working out the risks…</p>;
  if (risks.error) return <p className="text-sm text-[#c03654]">{risks.error.message}</p>;
  return <Risks data={risks.data!} />;
}

function Risks({ data }: { data: RiskAnalysis }) {
  const [view, setView] = useState<"inherent" | "residual">("inherent");
  const [editing, setEditing] = useState<RegisterRisk | "new" | null>(null);
  const live = data.register.filter((risk) => !risk.hidden);
  const shown = live.filter((risk) => risk.status !== "CLOSED");
  const scored = (risk: RegisterRisk) => (view === "residual" ? residualOf(risk) : { likelihood: risk.likelihood, impact: risk.impact });
  const ranked = [...live].sort((a, b) => scored(b).likelihood * scored(b).impact - scored(a).likelihood * scored(a).impact || a.title.localeCompare(b.title));
  // Numbered by the score before controls, so a risk keeps its number on both maps.
  const number = new Map([...live].sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact || a.title.localeCompare(b.title)).map((risk, i) => [risk.ref, i + 1]));
  const bands = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const risk of shown) bands[riskBand(scored(risk).likelihood * scored(risk).impact)] += 1;

  return (
    <div className="space-y-8">
      {data.missingRates.length > 0 && (
        <p className="rounded-lg bg-[#fff4e0] px-3 py-2 text-xs text-[#a15c00]">
          No exchange rate today for {data.missingRates.join(", ")}: those amounts are left out of the money below.
        </p>
      )}

      <section>
        <SectionHeading
          title="Risk map"
          hint="Each open risk placed by how likely it is and how bad it would be, 1 to 5 each. Before controls is the risk as it stands without them; after controls is what is left once they work."
          action={
            <div className="border-ink-200/60 flex gap-1 rounded-lg border bg-white p-0.5 text-xs print:hidden">
              {(["inherent", "residual"] as const).map((one) => (
                <button key={one} onClick={() => setView(one)} className={`rounded-md px-2.5 py-1 ${view === one ? "bg-brand-600 font-medium text-white" : "text-ink-600 hover:bg-ink-50"}`}>
                  {one === "inherent" ? "Before controls" : "After controls"}
                </button>
              ))}
            </div>
          }
        />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <Card>
            <HeatMap risks={shown} scored={scored} number={number} onOpen={setEditing} />
          </Card>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            {(Object.keys(bands) as (keyof typeof bands)[]).map((band) => (
              <div key={band} className={`rounded-xl px-4 py-3 ${bandStyles[band]}`}>
                <p className="text-[11px] font-medium tracking-wider uppercase">{bandLabels[band]}</p>
                <p className="text-2xl font-semibold">{bands[band]}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section>
        <SectionHeading
          title="Risk register"
          hint="Every risk, highest first. Click one to read it in full or change its scores, owner and controls."
          action={
            <Button variant="secondary" className="print:hidden" onClick={() => setEditing("new")}>
              Add a risk
            </Button>
          }
        />
        <Table>
          <thead>
            <tr>
              <Th>#</Th>
              <Th>Risk</Th>
              <Th>Area</Th>
              <Th>Before controls</Th>
              <Th>After controls</Th>
              <Th>Owner</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((risk) => (
              <tr key={risk.ref} onClick={() => setEditing(risk)} className={`hover:bg-ink-50/60 cursor-pointer ${risk.status === "CLOSED" ? "opacity-50" : ""}`}>
                <Td className="text-ink-400">{number.get(risk.ref)}</Td>
                <Td>
                  <p className="text-ink-900 font-medium">{risk.title}</p>
                  <p className="text-ink-500 line-clamp-1 text-xs font-light">{risk.description}</p>
                </Td>
                <Td className="whitespace-nowrap">{risk.category}</Td>
                <Td>
                  <BandBadge likelihood={risk.likelihood} impact={risk.impact} />
                </Td>
                <Td>{risk.residualLikelihood || risk.residualImpact ? <BandBadge {...residualOf(risk)} /> : <span className="text-ink-400 text-xs">Not scored</span>}</Td>
                <Td>{risk.owner || <span className="text-ink-400">—</span>}</Td>
                <Td>{statusLabels[risk.status]}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <TakenOff risks={data.register.filter((risk) => risk.hidden)} />
      </section>

      <ClientScenario rows={data.byClient} />
      <HotelScenario rows={data.byHotel} />
      <EventScenario rows={data.byEvent} />

      <section>
        <SectionHeading title="The legal side, and what Qatar and COVID taught us" hint="A summary of public sources to discuss with our lawyers — not legal advice." />
        <div className="grid gap-4 lg:grid-cols-2">
          {riskLessons.map((lesson) => (
            <Card key={lesson.title}>
              <h3 className="text-ink-900 mb-2 font-semibold">{lesson.title}</h3>
              <ul className="text-ink-700 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed">
                {lesson.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </section>

      {editing && <RiskPopup risk={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function HeatMap({
  risks,
  scored,
  number,
  onOpen,
}: {
  risks: RegisterRisk[];
  scored: (risk: RegisterRisk) => { likelihood: number; impact: number };
  number: Map<string, number>;
  onOpen: (risk: RegisterRisk) => void;
}) {
  const levels = [5, 4, 3, 2, 1];
  return (
    <div className="flex gap-2">
      <div className="text-ink-500 flex w-5 items-center justify-center text-[11px] font-medium tracking-wider uppercase [writing-mode:vertical-rl] rotate-180">Likelihood</div>
      <div className="flex-1">
        <div className="grid grid-cols-[6.5rem_repeat(5,minmax(0,1fr))] gap-1">
          {levels.map((likelihood) => (
            <div key={likelihood} className="contents">
              <div className="text-ink-600 flex items-center justify-end pr-2 text-right text-[11px]">
                {likelihoodLabels[likelihood]} <span className="text-ink-400 ml-1">{likelihood}</span>
              </div>
              {[1, 2, 3, 4, 5].map((impact) => {
                const here = risks.filter((risk) => scored(risk).likelihood === likelihood && scored(risk).impact === impact);
                return (
                  <div key={impact} className="flex min-h-16 flex-wrap content-start gap-1 rounded-md p-1.5" style={{ backgroundColor: bandFill[riskBand(likelihood * impact)] }}>
                    {here.map((risk) => (
                      <button
                        key={risk.ref}
                        title={risk.title}
                        onClick={() => onOpen(risk)}
                        className="text-ink-900 flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1.5 text-[11px] font-semibold shadow-sm hover:ring-2 hover:ring-[#614fc9]"
                      >
                        {number.get(risk.ref)}
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
          <div />
          {[1, 2, 3, 4, 5].map((impact) => (
            <div key={impact} className="text-ink-600 pt-1 text-center text-[11px]">
              <span className="text-ink-400">{impact}</span> {impactLabels[impact]}
            </div>
          ))}
        </div>
        <p className="text-ink-500 mt-1 text-center text-[11px] font-medium tracking-wider uppercase">Impact</p>
      </div>
    </div>
  );
}

function TakenOff({ risks }: { risks: RegisterRisk[] }) {
  const utils = api.useUtils();
  const restore = api.briefing.removeRisk.useMutation({ onSuccess: () => utils.briefing.risks.invalidate() });
  if (!risks.length) return null;
  return (
    <details className="mt-3 text-sm">
      <summary className="text-ink-500 cursor-pointer">▸ Taken off the register ({risks.length})</summary>
      <ul className="mt-2 space-y-1">
        {risks.map((risk) => (
          <li key={risk.ref} className="flex items-center gap-3">
            <span className="text-ink-600">{risk.title}</span>
            <button className="text-brand-700 text-xs font-medium hover:underline" onClick={() => restore.mutate({ ref: risk.ref, restore: true })}>
              Put back
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ScoreSelect({ value, onChange, labels, blank }: { value: number | null; onChange: (value: number | null) => void; labels: readonly string[]; blank?: string }) {
  return (
    <Select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {blank && <option value="">{blank}</option>}
      {[1, 2, 3, 4, 5].map((n) => (
        <option key={n} value={n}>
          {n} — {labels[n]}
        </option>
      ))}
    </Select>
  );
}

function RiskPopup({ risk, onClose }: { risk: RegisterRisk | null; onClose: () => void }) {
  const utils = api.useUtils();
  const done = () => {
    void utils.briefing.risks.invalidate();
    onClose();
  };
  const save = api.briefing.saveRisk.useMutation({ onSuccess: done });
  const remove = api.briefing.removeRisk.useMutation({ onSuccess: done });
  const [form, setForm] = useState({
    title: risk?.title ?? "",
    category: risk?.category ?? riskCategories[0],
    description: risk?.description ?? "",
    likelihood: risk?.likelihood ?? 3,
    impact: risk?.impact ?? 3,
    residualLikelihood: risk?.residualLikelihood ?? null,
    residualImpact: risk?.residualImpact ?? null,
    owner: risk?.owner ?? "",
    controls: risk?.controls ?? "",
    legal: risk?.legal ?? "",
    status: risk?.status ?? ("OPEN" as const),
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((was) => ({ ...was, [key]: value }));
  const categories = riskCategories.includes(form.category as (typeof riskCategories)[number]) ? riskCategories : [...riskCategories, form.category];
  return (
    <Popup
      size="medium"
      title={risk ? risk.title : "Add a risk"}
      subtitle={risk?.updatedAt ? `Last changed ${formatDate(risk.updatedAt)}` : risk?.starter ? "One of the starting risks — change anything to make it ours." : undefined}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ref: risk?.ref, ...form });
        }}
      >
        <Field label="Risk">
          <Input value={form.title} onChange={(e) => set("title", e.target.value)} required />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Area">
            <Select value={form.category} onChange={(e) => set("category", e.target.value)}>
              {categories.map((one) => (
                <option key={one}>{one}</option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={form.status} onChange={(e) => set("status", e.target.value as typeof form.status)}>
              {(Object.keys(statusLabels) as (keyof typeof statusLabels)[]).map((one) => (
                <option key={one} value={one}>
                  {statusLabels[one]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="What could happen">
          <Textarea rows={3} value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How likely">
            <ScoreSelect value={form.likelihood} onChange={(v) => set("likelihood", v ?? 1)} labels={likelihoodLabels} />
          </Field>
          <Field label="How bad">
            <ScoreSelect value={form.impact} onChange={(v) => set("impact", v ?? 1)} labels={impactLabels} />
          </Field>
          <Field label="How likely, after controls">
            <ScoreSelect value={form.residualLikelihood} onChange={(v) => set("residualLikelihood", v)} labels={likelihoodLabels} blank="Not scored" />
          </Field>
          <Field label="How bad, after controls">
            <ScoreSelect value={form.residualImpact} onChange={(v) => set("residualImpact", v)} labels={impactLabels} blank="Not scored" />
          </Field>
        </div>
        <p className="text-sm">
          Score: <BandBadge likelihood={form.likelihood} impact={form.impact} />
        </p>
        <Field label="Owner" hint="Who watches this risk and acts on it.">
          <Input value={form.owner} onChange={(e) => set("owner", e.target.value)} />
        </Field>
        <Field label="Controls — what we do about it">
          <Textarea rows={3} value={form.controls} onChange={(e) => set("controls", e.target.value)} />
        </Field>
        <Field label="Legal side">
          <Textarea rows={3} value={form.legal} onChange={(e) => set("legal", e.target.value)} />
        </Field>
        {(save.error ?? remove.error) && <p className="text-sm text-[#c03654]">{(save.error ?? remove.error)!.message}</p>}
        <div className="flex items-center justify-between gap-3 pt-2">
          {risk ? (
            <Button type="button" variant="danger" disabled={remove.isPending} onClick={() => remove.mutate({ ref: risk.ref })}>
              {risk.starter ? "Take off the register" : "Delete"}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </form>
    </Popup>
  );
}

function Slider({ label, value, onChange, max = 100 }: { label: string; value: number; onChange: (value: number) => void; max?: number }) {
  return (
    <label className="text-ink-700 flex flex-wrap items-center gap-3 text-[13px] print:hidden">
      {label}
      <input type="range" min={0} max={max} step={5} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-[#614fc9]" />
      <span className="text-ink-900 w-12 font-semibold">{value}%</span>
    </label>
  );
}

const Loss = ({ cents }: { cents: number }) => <span className={cents > 0 ? "font-semibold text-[#c03654]" : "text-ink-500"}>{cents > 0 ? `−${usd(cents)}` : usd(0)}</span>;

function ClientScenario({ rows }: { rows: RiskAnalysis["byClient"] }) {
  const [resell, setResell] = useState(0);
  return (
    <section>
      <SectionHeading
        title="If we lose a client"
        hint="The client stops paying or walks away. We keep what they have paid, and the rooms they bought are left with us. Whatever we can resell comes back. Biggest clients first."
        action={<Slider label="Rooms we manage to resell at cost" value={resell} onChange={setResell} />}
      />
      <Table>
        <thead>
          <tr>
            <Th>Client</Th>
            <Th>Share of sales</Th>
            <Th className="text-right">Contracted</Th>
            <Th className="text-right">Paid so far</Th>
            <Th className="text-right">Still owed</Th>
            <Th className="text-right">Their rooms cost us</Th>
            <Th className="text-right">Margin we lose</Th>
            <Th className="text-right">Our loss</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const loss = Math.max(0, Math.round(row.roomCost * (1 - resell / 100)) - row.received);
            return (
              <tr key={row.id}>
                <Td>
                  <p className="text-ink-900 font-medium">{row.name}</p>
                  <p className="text-ink-500 text-xs font-light">
                    {row.events.join(", ")}
                    {row.soldNights ? ` · ${row.soldNights} room-nights` : ""}
                  </p>
                </Td>
                <Td>
                  <span className={row.share >= 0.25 ? "font-semibold text-[#b4530a]" : ""}>{pct(row.share)}</span>
                </Td>
                <Td className="text-right">{usd(row.contracted)}</Td>
                <Td className="text-right">{usd(row.received)}</Td>
                <Td className="text-right">{usd(row.stillOwed)}</Td>
                <Td className="text-right">{usd(row.roomCost)}</Td>
                <Td className="text-right">{usd(Math.max(0, row.margin))}</Td>
                <Td className="text-right">
                  <Loss cents={loss} />
                </Td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <Td className="text-ink-500">No client contracts yet.</Td>
            </tr>
          )}
        </tbody>
      </Table>
      <p className="text-ink-500 mt-2 text-xs font-light">
        Our loss is what their rooms cost us, less what we resell, less what they already paid. A client with a quarter or more of sales is marked: losing them alone moves the whole year.
      </p>
    </section>
  );
}

function HotelScenario({ rows }: { rows: RiskAnalysis["byHotel"] }) {
  const [premium, setPremium] = useState(50);
  return (
    <section>
      <SectionHeading
        title="If we lose a hotel"
        hint="The hotel or landlord does not honour the agreement: it closes, goes bankrupt or sells our rooms to someone else. We must rehouse the guests we sold rooms to, at event-time prices, and may not get back what we paid."
        action={<Slider label="Rehousing costs more than we paid by" value={premium} onChange={setPremium} max={300} />}
      />
      <Table>
        <thead>
          <tr>
            <Th>Property</Th>
            <Th>Guests of</Th>
            <Th className="text-right">Room-nights sold / bought</Th>
            <Th className="text-right">Paid to them</Th>
            <Th className="text-right">Extra to rehouse</Th>
            <Th className="text-right">Our loss if rehoused</Th>
            <Th className="text-right">Client money if we can't rehouse</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const extra = Math.round(row.soldCost * (premium / 100));
            return (
              <tr key={`${row.eventId}|${row.id}`}>
                <Td>
                  <p className="text-ink-900 font-medium">{row.name}</p>
                  <p className="text-ink-500 text-xs font-light">{row.event}</p>
                </Td>
                <Td className="max-w-56 text-xs">{row.clients.join(", ") || <span className="text-ink-400">No one yet</span>}</Td>
                <Td className="text-right">
                  {row.soldNights} / {row.boughtNights}
                </Td>
                <Td className="text-right">{usd(row.paid)}</Td>
                <Td className="text-right">{usd(extra)}</Td>
                <Td className="text-right">
                  <Loss cents={row.paid + extra} />
                </Td>
                <Td className="text-right">{usd(row.soldRevenue)}</Td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <Td className="text-ink-500">No rooms bought yet.</Td>
            </tr>
          )}
        </tbody>
      </Table>
      <p className="text-ink-500 mt-2 text-xs font-light">
        Our loss if rehoused assumes the money already paid to them does not come back, and the sold rooms are bought again elsewhere at the premium above. If we cannot rehouse, clients are owed back what those rooms sold for, and claims may follow.
      </p>
    </section>
  );
}

function EventScenario({ rows }: { rows: RiskAnalysis["byEvent"] }) {
  return (
    <section>
      <SectionHeading
        title="If an event is cancelled"
        hint="What changes hands depends on each agreement's force majeure and cancellation wording. Three outcomes, best to worst."
      />
      <Table>
        <thead>
          <tr>
            <Th>Event</Th>
            <Th className="text-right">Committed to hotels</Th>
            <Th className="text-right">Paid out</Th>
            <Th className="text-right">Contracted with clients</Th>
            <Th className="text-right">Received</Th>
            <Th>Next hotel cancellation date</Th>
            <Th className="text-right">Everyone keeps what's paid</Th>
            <Th className="text-right">Hotels hold us, clients let off</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <Td>
                <p className="text-ink-900 font-medium">{row.name}</p>
                <p className="text-ink-500 text-xs font-light">{formatDate(row.startDate)}</p>
              </Td>
              <Td className="text-right">{usd(row.committed)}</Td>
              <Td className="text-right">{usd(row.paidOut)}</Td>
              <Td className="text-right">{usd(row.contracted)}</Td>
              <Td className="text-right">{usd(row.received)}</Td>
              <Td>{row.nextCutoff ? formatDate(row.nextCutoff) : <span className="text-ink-400">—</span>}</Td>
              <Td className="text-right">
                <span className={row.freeze < 0 ? "font-semibold text-[#c03654]" : "text-[#0a7a47]"}>{row.freeze < 0 ? `−${usd(-row.freeze)}` : `+${usd(row.freeze)}`}</span>
              </Td>
              <Td className="text-right">
                <Loss cents={-row.worst} />
              </Td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <Td className="text-ink-500">No contracts yet.</Td>
            </tr>
          )}
        </tbody>
      </Table>
      <ul className="text-ink-500 mt-2 list-disc space-y-0.5 pl-5 text-xs font-light">
        <li>
          <strong className="font-medium">Best — force majeure works on both sides:</strong> hotels refund us and we refund clients. We lose our own costs only.
        </li>
        <li>
          <strong className="font-medium">Everyone keeps what's paid:</strong> nothing more is paid either way. We keep client money received and lose what we paid hotels.
        </li>
        <li>
          <strong className="font-medium">Worst — hotels hold us, clients are let off:</strong> we owe hotels everything we committed and give clients their money back. This is the gap
          back-to-back terms close.
        </li>
        <li>Before the next hotel cancellation date, part of the commitment can still be returned under that agreement's terms.</li>
      </ul>
    </section>
  );
}
