import type { SVGProps } from "react";

import { useActiveBrand } from "../brand";
import { T3Wordmark } from "./T3Wordmark";

/** The app mark: the active brand's logo, or the T3 wordmark. */
export function AppMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  const brand = useActiveBrand();
  if (brand === null) return <T3Wordmark className={className} {...props} />;
  return (
    <img
      alt={props["aria-label"] ?? ""}
      aria-hidden={props["aria-hidden"]}
      className={className}
      src={brand.logo}
    />
  );
}
