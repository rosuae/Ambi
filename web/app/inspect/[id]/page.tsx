"use client";

import { Camera, Crosshair, Satellite } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import StateBadge from "@/components/StateBadge";
import { useData } from "@/lib/data";
import { getProject, loadIndex } from "@/lib/registry";
import FootprintPlan from "./FootprintPlan";
import { distanceToFootprint, FAR_M, fmtDist, insidePoint, projector, type XY } from "./geo";

type Fix = { lat: number; lon: number; accuracyM: number; at: string; simulated: boolean };
type Answer = boolean | null;
const CHECKS = [
  ["standing", "Is the structure standing?", "standing"],
  ["works", "Are construction works visible?", "works"],
  ["active", "Is the site active (people, machines)?", "active"],
] as const;
type Checks = Record<(typeof CHECKS)[number][0], Answer>;
type Inspection = { at: string; fix: Fix; distanceM: number; checks: Checks; note: string; photo?: string };

const key = (id: string) => `ambi.inspections.${id}`;
const fmtDate = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const NO_CHECKS: Checks = { standing: null, works: null, active: null };

function readSaved(id: string): Inspection[] {
  try {
    const v = JSON.parse(localStorage.getItem(key(id)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// Phone photos are several MB; localStorage holds ~5 MB, so keep a small JPEG.
async function shrink(file: File, max = 640): Promise<string> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c.toDataURL("image/jpeg", 0.7);
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border py-5">
      <h2 className="flex items-baseline gap-3 font-semibold">
        <span className="text-sm tabular-nums text-muted">{n}</span>
        {title}
      </h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

export default function InspectPage() {
  const { id } = useParams<{ id: string }>();
  return <Inspect key={id} id={id} />; // key: a new project starts with a clean form
}

function Inspect({ id }: { id: string }) {
  const { data: index, error: indexError } = useData(loadIndex); // memoised: no extra request
  const { data: rp, error: projectError } = useData(() => getProject(id), [id]); // id is fixed: the parent keys on it
  const error = indexError ?? projectError;
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [photo, setPhoto] = useState<string | undefined>();
  const [checks, setChecks] = useState<Checks>(NO_CHECKS);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<Inspection[]>([]);
  const [done, setDone] = useState<Inspection | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => setSaved(readSaved(id)), [id]);

  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!index) return <p className="p-6 text-muted">Loading…</p>;
  if (!index.projects.some((e) => e.id === id)) return <p className="p-6">Project {id} not found. <Link href="/queue" className="underline">Inspector queue</Link></p>;
  if (!rp) return <p className="p-6 text-muted">Loading…</p>;

  const p = rp.project;
  const ring = rp.footprint.coordinates[0];
  const { toXY, toLonLat } = projector(ring);
  const poly = ring.map((c) => toXY(c[0], c[1]));
  const fixXY: XY | undefined = fix ? toXY(fix.lon, fix.lat) : undefined;
  const distanceM = fixXY ? distanceToFootprint(fixXY, poly) : null;

  function locate() {
    // Insecure origins still expose navigator.geolocation but always answer PERMISSION_DENIED.
    if (!window.isSecureContext) return setGeoMsg("Location needs HTTPS (or localhost). Use the simulated position for the demo.");
    if (!("geolocation" in navigator)) return setGeoMsg("This browser has no geolocation.");
    setLocating(true);
    setGeoMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setFix({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracyM: pos.coords.accuracy, at: new Date(pos.timestamp).toISOString(), simulated: false });
      },
      (err) => {
        setLocating(false);
        setGeoMsg(err.code === err.PERMISSION_DENIED ? "Location permission was denied." : `Position unavailable: ${err.message || "no fix"}.`);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  // Demo only: drops the pin inside the footprint so the flow can be shown without a GNSS fix.
  function simulate() {
    const [lon, lat] = toLonLat(insidePoint(poly));
    setFix({ lat, lon, accuracyM: 10, at: new Date().toISOString(), simulated: true });
  }

  async function onPhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ""; // allow picking the same file again
    if (!file) return;
    try {
      setPhoto(await shrink(file));
    } catch {
      setSaveMsg("Could not read that photo. Try another one.");
    }
  }

  function record() {
    if (!fix || distanceM == null) return;
    const entry: Inspection = { at: new Date().toISOString(), fix, distanceM, checks, note: note.trim(), photo };
    let next = [entry, ...saved];
    try {
      localStorage.setItem(key(id), JSON.stringify(next));
      setSaveMsg(null);
    } catch {
      // Storage full or blocked: keep the record without its photo rather than lose it.
      try {
        next = [{ ...entry, photo: undefined }, ...saved];
        localStorage.setItem(key(id), JSON.stringify(next));
        setSaveMsg("Device storage is full, so the photo was not kept. Everything else was recorded.");
      } catch {
        return setSaveMsg("This browser blocks local storage, so the inspection could not be recorded.");
      }
    }
    setSaved(next);
    setDone(next[0]);
    setPhoto(undefined);
    setChecks(NO_CHECKS);
    setNote("");
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-md px-4 pb-16 pt-4">
        <Link href={`/project/${id}`} className="text-sm text-muted hover:text-foreground">← Project</Link>
        <h1 className="mt-2 line-clamp-3 font-semibold leading-snug">{p.name}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <StateBadge state={p.state} />
          <span>{p.city}, {p.source}</span>
        </div>

        <div className="mt-4 aspect-[4/3] overflow-hidden rounded-lg border border-border bg-panel">
          <FootprintPlan poly={poly} fix={fixXY} accuracyM={fix?.accuracyM} distanceM={distanceM} />
        </div>
        {distanceM != null && distanceM > FAR_M && (
          <p className="mt-1 text-xs text-muted">You are {fmtDist(distanceM)}, off the plan in the direction of the blue arrow.</p>
        )}

        <Step n={1} title="Your position">
          <button onClick={locate} disabled={locating}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-3 font-medium text-white hover:bg-blue-500 disabled:opacity-60">
            <Crosshair size={18} /> {locating ? "Getting position…" : fix && !fix.simulated ? "Update position" : "Get my position"}
          </button>
          {geoMsg && (
            <div className="rounded-md border border-amber-500/40 p-3 text-sm">
              <p className="text-amber-400">{geoMsg}</p>
              <button onClick={simulate} className="mt-2 underline">Use simulated position (demo)</button>
            </div>
          )}
          {fix && distanceM != null && (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="col-span-2"><dt className="text-muted">Distance</dt><dd className="text-lg first-letter:uppercase">{fmtDist(distanceM)}</dd></div>
              <div><dt className="text-muted">Accuracy</dt><dd>±{Math.round(fix.accuracyM)} m</dd></div>
              <div><dt className="text-muted">Fix time</dt><dd>{fmtDate(fix.at)}</dd></div>
              <div className="col-span-2"><dt className="text-muted">Coordinates</dt><dd className="tabular-nums">{fix.lat.toFixed(6)}, {fix.lon.toFixed(6)}</dd></div>
            </dl>
          )}
          {fix?.simulated ? (
            <p className="rounded-md bg-amber-500/15 p-3 text-sm text-amber-300">
              Simulated position (demo). This is not a real GNSS fix and proves nothing about where the inspector stood.
            </p>
          ) : (
            <p className="flex gap-2 rounded-md bg-panel p-3 text-xs text-muted">
              <Satellite size={16} className="mt-0.5 shrink-0" />
              <span><span className="text-foreground">Galileo-ready:</span> position from device GNSS (constellation not exposed by the browser); OSNMA authentication on roadmap.</span>
            </p>
          )}
        </Step>

        <Step n={2} title="Photo">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border px-4 py-3 text-sm hover:border-muted">
            <Camera size={18} /> {photo ? "Retake photo" : "Take photo"}
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onPhoto(e.target)} />
          </label>
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL, nothing to optimise */}
          {photo && <img src={photo} alt="Site photo to attach" className="w-full rounded-md" />}
        </Step>

        <Step n={3} title="Checklist">
          {CHECKS.map(([k, label]) => (
            <fieldset key={k} className="flex items-center justify-between gap-3 text-sm">
              <legend className="float-left">{label}</legend>
              <div className="flex shrink-0 gap-1">
                {([true, false] as const).map((v) => (
                  <button key={String(v)} type="button" aria-pressed={checks[k] === v}
                    onClick={() => setChecks({ ...checks, [k]: checks[k] === v ? null : v })}
                    className={`rounded-md border px-3 py-1.5 ${checks[k] === v ? "border-foreground bg-foreground text-background" : "border-border text-muted"}`}>
                    {v ? "Yes" : "No"}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
        </Step>

        <Step n={4} title="Note">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="What do you see on site?"
            className="w-full rounded-md border border-border bg-panel p-3 text-sm placeholder:text-muted" />
        </Step>

        <button onClick={record} disabled={!fix}
          className="w-full rounded-md bg-foreground px-4 py-3 font-medium text-background disabled:opacity-40">
          {fix ? "Record inspection" : "Get a position first"}
        </button>
        {saveMsg && <p className="mt-2 text-sm text-amber-400">{saveMsg}</p>}
        <p className="mt-2 text-xs text-muted">Demo: inspections are stored only in this browser, on this device. Nothing is uploaded.</p>

        {done && (
          <div role="status" className="mt-5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
            <p className="font-semibold">Field inspection recorded — {fmtDate(done.at)}, {fmtDist(done.distanceM)}</p>
            {done.fix.simulated && <p className="mt-1 text-amber-300">Position was simulated (demo).</p>}
          </div>
        )}

        <section className="mt-8">
          <h2 className="font-semibold">Previous inspections on this device</h2>
          {saved.length === 0 ? (
            <p className="mt-2 text-sm text-muted">None yet. Your first recorded inspection will appear here.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {saved.map((s) => (
                <li key={s.at} className="flex gap-3 py-3 text-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
                  {s.photo && <img src={s.photo} alt="" className="h-14 w-14 shrink-0 rounded object-cover" />}
                  <div>
                    <p>{fmtDate(s.at)}, {fmtDist(s.distanceM)}{s.fix.simulated && <span className="text-amber-300"> (simulated)</span>}</p>
                    <p className="text-xs text-muted">
                      {CHECKS.map(([k, , short]) => `${short}: ${s.checks[k] == null ? "–" : s.checks[k] ? "yes" : "no"}`).join("; ")}
                    </p>
                    {s.note && <p className="mt-1">{s.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
