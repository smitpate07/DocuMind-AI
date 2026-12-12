import { motion } from "framer-motion";
import particleWave from "@/assets/documind_particle_wave_v2.jpg.asset.json";
import { ParticleField } from "./ParticleField";

/**
 * The particle-wave image background, gently animated: drifting particles and (normal mode) a slow light sweep.
 * `calm` = fewer, slower particles and no sweep, for pages people read and work on.
 */
export function ParticleBackground({ overlay = true, motion: mode = "normal" }: { overlay?: boolean; motion?: "normal" | "calm" }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-background">
      <motion.img
        src={particleWave.url}
        alt=""
        className="particle-bg-image h-full w-full select-none object-cover object-center"
        initial={{ scale: 1.055 }}
        animate={{ scale: 1 }}
        transition={{ duration: 1.5, ease: [0.22, 1, 0.36, 1] }}
        draggable={false}
      />
      {overlay && <div className="absolute inset-0 bg-background/15" />}
      {mode === "normal" && (
        <div className="absolute inset-0 overflow-hidden dark:mix-blend-screen">
          <div className="absolute inset-y-0 w-1/3 bg-linear-to-r from-transparent via-primary/10 to-transparent [animation:shimmer_11s_ease-in-out_infinite]" />
        </div>
      )}
      <ParticleField mode={mode} />
    </div>
  );
}
