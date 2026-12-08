"use client";

import { useEffect, useState } from "react";
import { detectAdena, type AdenaDetection } from "@/lib/wallet/adena-detect";

/**
 * Detects Adena after mount. Extensions can inject their provider slightly
 * after the page's scripts run, so detection is retried briefly before
 * concluding the wallet is not installed.
 */
export function useAdenaDetection(): AdenaDetection | null {
  const [detection, setDetection] = useState<AdenaDetection | null>(null);

  useEffect(() => {
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const result = detectAdena();
      if (result.status === "not-installed" && attempts < 5) {
        attempts += 1;
        timer = setTimeout(run, 300);
        return;
      }
      setDetection(result);
    };
    run();
    return () => clearTimeout(timer);
  }, []);

  return detection;
}
