import { ParticleField } from "./ParticleField";

export function Ambient() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute -left-[10%] -top-[20%] h-[60vmax] w-[60vmax] rounded-full bg-electric/10 blur-3xl [animation:drift_18s_ease-in-out_infinite]" />
      <div className="absolute -bottom-[25%] -right-[10%] h-[55vmax] w-[55vmax] rounded-full bg-accent/10 blur-3xl [animation:drift_22s_ease-in-out_infinite_reverse]" />
      <div className="absolute inset-0 opacity-[0.07] [background-image:linear-gradient(var(--primary)_1px,transparent_1px),linear-gradient(90deg,var(--primary)_1px,transparent_1px)] [background-size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_75%)]" />
      <ParticleField />
    </div>
  );
}
