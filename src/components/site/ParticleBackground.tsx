import { motion } from "framer-motion";
import particleWave from "@/assets/documind_particle_wave_v2.jpg.asset.json";

export function ParticleBackground({ overlay = true }: { overlay?: boolean }) {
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
    </div>
  );
}
