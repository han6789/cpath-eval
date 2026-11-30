/** Original CPathEval vector studies: input, transformation and growing ideas.
 * Abstract artwork is decorative; progress always comes from the live APIs. */
export default function LearningArt({ kind = "growth", className = "" }: { kind?: "growth" | "checkpoint" | "spiral"; className?: string }) {
  return <svg className={`learning-art ${className}`} viewBox="0 0 480 300" fill="none" aria-hidden="true">
    {kind === "growth" ? <>
      <circle className="art-sun" cx="382" cy="61" r="44" fill="#FFCC63" />
      <path d="M55 265H438" stroke="#24493A" strokeWidth="2" />
      <path d="M94 264C94 170 185 220 185 133S315 165 315 56" stroke="#24493A" strokeWidth="18" strokeLinecap="round" />
      <path className="art-leaf" d="M185 169C97 169 97 88 185 103V169Z" fill="#A9D577" />
      <path d="M185 126C185 60 266 60 266 126H185Z" fill="#FF896F" />
      <path d="M315 110C247 110 247 28 315 28V110Z" fill="#98C9DB" />
      <g transform="rotate(7 337 212)"><rect x="263" y="159" width="152" height="105" rx="12" fill="#24493A" /><path d="m284 182-10 11 10 11m109-22 10 11-10 11" stroke="#D9EFAC" strokeWidth="3" strokeLinecap="round" /><text x="299" y="200" fontSize="21" fill="#E4F3C4" fontFamily="Consolas,monospace">a + b</text><path d="M285 226H383m-9-8 9 8-9 8" stroke="#A4CDDC" strokeWidth="3" strokeLinecap="round" /><circle cx="292" cy="244" r="3" fill="#FF896F" /><path d="M305 244h39" stroke="#F9FBEF" strokeWidth="2" /></g>
      <circle cx="94" cy="265" r="18" fill="#FF896F" /><path d="m408 282 12-18 12 18" stroke="#24493A" strokeWidth="2" />
      <path d="M39 122v24m-12-12h24M348 112v14m-7-7h14" stroke="#789778" strokeWidth="2" />
    </> : kind === "checkpoint" ? <>
      <path d="M32 240H136V178H241V113H348V49H449" stroke="#D87556" strokeWidth="4" strokeDasharray="7 7" />
      <path d="M32 272H139V212H243V149H348V85H449" stroke="#24493A" strokeWidth="15" strokeLinejoin="round" />
      <circle cx="139" cy="208" r="30" fill="#FBC761" /><path d="m125 209 10 10 18-23" stroke="#24493A" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="347" cy="81" r="27" fill="#FBF8EE" stroke="#24493A" strokeWidth="3" /><path d="M348 61v40m0-39h24l-7 11 7 10h-24" fill="#FF896F" stroke="#24493A" strokeWidth="2" strokeLinejoin="round" />
      <path d="m218 71 12-18 12 18m-12-18v41M392 236l12-18 12 18" stroke="#D87556" strokeWidth="3" />
    </> : <>
      <ellipse cx="238" cy="150" rx="184" ry="108" stroke="#88A5CC" strokeWidth="2" transform="rotate(-13 238 150)" />
      <path d="M73 180C87 67 270 26 364 96S291 285 196 226 165 85 260 105 341 207 273 208" stroke="#315478" strokeWidth="18" strokeLinecap="round" />
      <circle cx="77" cy="164" r="25" fill="#B7DA7F" /><circle cx="363" cy="97" r="28" fill="#FFAB8E" /><circle cx="276" cy="207" r="32" fill="#F8CD67" />
      <path d="m266 205 9 9 18-20" stroke="#24493A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /><path d="M409 208v26m-13-13h26M154 43v18m-9-9h18" stroke="#6388A8" strokeWidth="2" />
    </>}
  </svg>;
}
