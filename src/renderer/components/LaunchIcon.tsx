import { memo } from "react";
import { Icon, type IconName } from "./Icon";

// Application artwork only. The launcher owns the mask, lighting and motion.
const plates = {
  calculator: ["#ffa938", "#f98e32", "#f16a21"],
  data: ["#2ab4f6", "#2896ed", "#1463d4"],
  spectrum: ["#293c69", "#373865", "#482965"],
  hplc: ["#2b7de0", "#2667cd", "#1944b0"],
  structure: ["#506ceb", "#4d5edf", "#3d3fbd"],
  wavefunction: ["#73c0df", "#66a9dc", "#5393cf"],
  literature: ["#225fa4", "#205196", "#0e3c81"],
  reading: ["#84cefa", "#73b9ef", "#508edb"],
  preview: ["#f79f30", "#f18427", "#ec681c"],
  knowledge: ["#30aff0", "#298ee6", "#196bd7"],
  docx: ["#279ec5", "#2189ba", "#10649e"],
  ocr: ["#464eae", "#4144a2", "#2b278a"],
  deepresearch: ["#73ddf8","#228ced","#254bc0"],
  research: ["#4144a2", "#343794", "#262783"],
  experiment: ["#26cae9", "#2aa6db", "#117cc8"],
  design: ["#f1faff", "#d6ecfa", "#a7ccec"],
  separate: ["#40c5d6", "#2db0c4", "#1c90ae"],
  optimization: ["#21c8be", "#1babaf", "#0988a1"],
  reaction: ["#2d7ce0", "#276cd5", "#1a4ebd"],
  draw: ["#3eb5f1", "#329be9", "#1d6ccd"],
  model: ["#30c6e2", "#2da9d8", "#1980c1"],
  project: ["#244676", "#213a6c", "#102458"],
  terminal: ["#a4a6a9", "#5c5c60", "#323235"],
  settings: ["#e1e2e4", "#b3b6bb", "#7e8087"],
} as const;

// Paint servers shared by full-size tiles, reordering previews and small shortcuts.
const paints = {
  pearl: ["#fff", "#d5ecff", "#82ade0"],
  frost: ["#e9feff", "#a6e4ff", "#68bbf0"],
  glass: ["#cdfcff", "#74e5ff", "#2597e9"],
  turquoise: ["#d5ffff", "#71ecee", "#22bfcf"],
  water: ["#7bfbfd", "#13d5cf", "#0099af"],
  tube: ["#9bb9d0", "#f4fdff", "#b9eaff", "#88a0c1"],
  nickel: ["#faffff", "#c3d6e7", "#798ca9"],
  bar: ["#94efff", "#50c9fa", "#4496ec"],
  barBright: ["#87faff", "#2ed6fc", "#1784ec"],
  orbit: ["#95ecff", "#7eabff", "#c995ff"],
  indigo: ["#ccedff", "#8c9df5", "#6056cb"],
  study: ["#fffff4", "#fff3ce", "#ffca95"],
  spine1: ["#589cdb", "#235fa7", "#143d86"],
  spine2: ["#47c9ff", "#1995da", "#1266b3"],
  spine3: ["#84eafe", "#50c4fc", "#299be0"],
  rays: ["#e1dcff", "#abacff", "#7573dc"],
  lavender: ["#fbf6ff", "#d5c5fe", "#978ae0"],
  notebook: ["#6fd3ff", "#4896fb", "#4655ce"],
  display: ["#27292b", "#1c1f23", "#101216"],
  steel: ["#fcfcfc", "#cfd2d6", "#7b7d83"],
  mesh: ["#4cd5dd", "#7ddff2", "#4976e0", "#303cab"],
} as const;
const paint = (name: keyof typeof paints) => "url(#il-art-" + name + ")";
const pearl = paint("pearl"),
  frost = paint("frost"),
  glass = paint("glass"),
  metal = paint("nickel");
const gleam = "#f4ffff";
const lift = { filter: "drop-shadow(0 1.7px 1.4px #061f5459) drop-shadow(0 4px 4px #06245626)" };
const warm = { filter: "drop-shadow(0 1.6px 1.3px #972d0080) drop-shadow(0 3px 3px #7a270033)" };

export const LaunchMaterials = memo(function LaunchMaterials() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" className="launch-materials">
      <defs>
        {Object.entries(paints).map(([name, colors]) => (
          <linearGradient
            key={name}
            id={"il-art-" + name}
            x1="0"
            y1="0"
            x2={name === "tube" ? 1 : 0}
            y2={name === "tube" ? 0 : 1}
          >
            {colors.map((c, i) => (
              <stop key={i} offset={i / (colors.length - 1)} stopColor={c} />
            ))}
          </linearGradient>
        ))}
        <radialGradient id="il-art-orb" cx=".31" cy=".17" r=".87">
          <stop stopColor="#acfbff" />
          <stop offset=".3" stopColor="#49d4fb" />
          <stop offset=".74" stopColor="#259aec" />
          <stop offset="1" stopColor="#1654bf" />
        </radialGradient>
        <radialGradient id="il-art-aqua" cx=".33" cy=".13" r=".95">
          <stop stopColor="#c8ffff" />
          <stop offset=".36" stopColor="#60f6fa" />
          <stop offset=".78" stopColor="#27c6e5" />
          <stop offset="1" stopColor="#0f81cd" />
        </radialGradient>
        <radialGradient id="il-art-lens" cx=".72" cy=".3" r=".82">
          <stop stopColor="#f5fbff" stopOpacity=".2" />
          <stop offset=".7" stopColor="#9dddff" stopOpacity=".33" />
          <stop offset="1" stopColor="#5387d4" stopOpacity=".62" />
        </radialGradient>
        <radialGradient id="il-art-petal" cx=".32" cy=".14" r="1">
          <stop stopColor="#68efff" />
          <stop offset=".23" stopColor="#24c4f6" />
          <stop offset=".64" stopColor="#176ddd" />
          <stop offset="1" stopColor="#2b44c8" />
        </radialGradient>
        <radialGradient id="il-art-petal-light" cx=".32" cy=".14" r="1">
          <stop stopColor="#d1ffff" />
          <stop offset=".4" stopColor="#66eaff" />
          <stop offset=".82" stopColor="#36b9fc" />
          <stop offset="1" stopColor="#356ce0" />
        </radialGradient>
        <linearGradient id="il-art-spectrum">
          {["#9329c9", "#4c6cfb", "#09d7f4", "#4cdb7c", "#f8d931", "#ff7132", "#ef3745"].map((c, i) => (
            <stop key={c} offset={i / 6} stopColor={c} />
          ))}
        </linearGradient>
        <linearGradient id="il-art-sail" x1=".18" y1=".28" x2=".78" y2=".78">
          <stop stopColor="#1ab5d9" />
          <stop offset=".46" stopColor="#9bfff1" />
          <stop offset=".68" stopColor="#51bcff" />
          <stop offset="1" stopColor="#4a62d3" />
        </linearGradient>
        <linearGradient id="il-art-handle" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#090f1e" />
          <stop offset=".43" stopColor="#1c3456" />
          <stop offset=".7" stopColor="#526b8e" />
          <stop offset="1" stopColor="#10172b" />
        </linearGradient>
        <radialGradient id="il-art-motor">
          <stop stopColor="#101217" />
          <stop offset=".57" stopColor="#474a50" />
          <stop offset=".84" stopColor="#141517" />
          <stop offset="1" stopColor="#37373c" />
        </radialGradient>
        <linearGradient id="il-art-peak" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#a3f8ff" stopOpacity=".6" />
          <stop offset="1" stopColor="#53c6ff" stopOpacity=".18" />
        </linearGradient>
      </defs>
    </svg>
  );
});

function Orb({
  x,
  y,
  r = 6,
  shade = "orb",
}: {
  x: number;
  y: number;
  r?: number;
  shade?: "orb" | "aqua" | "ice" | "violet";
}) {
  const fill = shade === "ice" ? pearl : shade === "violet" ? paint("indigo") : "url(#il-art-" + shade + ")";
  return <circle cx={x} cy={y} r={r} fill={fill} stroke="#deffff" strokeOpacity=".55" strokeWidth=".9" />;
}
function Grid() {
  return (
    <path
      stroke="#fff"
      strokeWidth=".82"
      opacity=".19"
      d="M5 18H91M5 33H91M5 48H91M5 63H91M5 78H91M18 5V91M33 5V91M48 5V91M63 5V91M78 5V91"
    />
  );
}
function Column({ fluid = false }: { fluid?: boolean }) {
  return (
    <g stroke="#fff" strokeOpacity=".55" strokeWidth=".8">
      <rect x="-3.1" y="-25" width="6.2" height="50" rx="1.6" fill={paint("tube")} />
      <rect
        x="-5.4"
        y="-16"
        width="10.8"
        height="32"
        rx="2.5"
        fill={paint("tube")}
        fillOpacity={fluid ? 0.62 : 1}
      />
      {fluid && (
        <g stroke="none">
          <rect x="-5" y="-7" width="10" height="21" fill={glass} />
          <rect x="-5" y="-8" width="10" height="6" fill="#a3ebbf" />
          <rect x="-5" y="5" width="10" height="8" fill="#2389be" />
        </g>
      )}
      <path d="M-3 -13V13" opacity=".78" strokeWidth="1.3" />
      {[-19, 12].map((y) => (
        <rect key={y} x="-7.6" y={y} width="15.2" height="7.1" rx="1.65" fill={metal} />
      ))}
    </g>
  );
}
function Flask({ blue = false }: { blue?: boolean }) {
  return (
    <g>
      <path
        d="M-8 -23V-9L-21 18Q-24 25-16 25H16Q24 25 21 18L8-9V-23Z"
        fill={blue ? pearl : paint("turquoise")}
        fillOpacity=".5"
        stroke="#caefff"
        strokeWidth="2.4"
      />
      <path
        d="M-11 1Q-6 -2 1 1T11 1L18 17Q20 22 15 22H-15Q-20 22-18 17Z"
        fill={blue ? paint("notebook") : paint("water")}
        opacity=".94"
      />
      <path d="M-10 1Q-5-2 1 1T10 1" stroke={gleam} strokeWidth="1.2" opacity=".64" />
      <path d="M-6-19V-9L-16 13" stroke={gleam} strokeWidth="2" opacity=".52" />
      <rect x="-10.6" y="-26" width="21.2" height="5" rx="2.1" fill={pearl} />
      <g fill="#e2ffff">
        <circle cx="-5" cy="9" r="2.7" opacity=".83" />
        <circle cx="5" cy="14" r="2.1" opacity=".65" />
        <circle cx="4" cy="6" r="1.4" opacity=".9" />
      </g>
    </g>
  );
}

function Spectrum() {
  const trace =
    "M-2 75H10C22 75 20 44 25 44C29 44 27 75 37 75S45 14 49 14C53 14 51 75 61 75S69 48 73 48C77 48 73 75 86 75H98";
  const area = trace + "V98H-2Z";
  return (
    <>
      <g opacity=".42">
        <Grid />
      </g>
      <path d={area} fill="url(#il-art-spectrum)" opacity=".82" style={{ filter: "blur(6px)" }} />
      <path d={area} fill="url(#il-art-spectrum)" opacity=".74" />
      <path d={trace} stroke="url(#il-art-spectrum)" strokeWidth="6" style={{ filter: "blur(2.8px)" }} />
      <path d={trace} stroke="#fffffc" strokeWidth="1.55" opacity=".9" />
    </>
  );
}

function Orbit() {
  return (
    <g style={lift}>
      {[67, 18, -47].map((angle, i) => (
        <ellipse
          key={angle}
          cx="48"
          cy="48"
          rx={i === 0 ? 39 : 38.5}
          ry={i === 0 ? 13 : 14}
          transform={"rotate(" + angle + " 48 48)"}
          stroke={paint("orbit")}
          strokeWidth={i === 0 ? 2 : 2.8}
          opacity={i === 0 ? 0.72 : 1}
        />
      ))}
      <Orb x={48} y={48} r={8.3} />
      <Orb x={69} y={19.5} r={6.6} />
      <Orb x={27} y={76} r={5.8} />
    </g>
  );
}

function Orbital() {
  return (
    <g style={lift}>
      {[0, 90, 180, 270].map((angle) => (
        <g key={angle} transform={"rotate(" + angle + " 48 48)"}>
          <path
            d="M48 48C38 48 20 45 15 34C9 21 21 9 33 15C44 20 48 37 48 48Z"
            fill={angle % 180 === 0 ? "url(#il-art-petal)" : "url(#il-art-petal-light)"}
            stroke="#b1f6ff"
            strokeOpacity=".74"
            strokeWidth="1.1"
          />
          <path d="M16 34C11 22 20 11 31 16" stroke="#e6ffff" strokeWidth="1.5" opacity=".5" />
          <path d="M16 31Q21 42 39 45Q21 40 21 25Z" fill="#cbfeff" opacity=".14" />
        </g>
      ))}
      <circle cx="48" cy="48" r="1.85" fill="#bff6ff" />
    </g>
  );
}

function Lookup() {
  return (
    <g style={lift}>
      <g transform="rotate(11 53 49)">
        <path d="M22 25H65L75 36V80H22Z" fill="#adc9ed" opacity=".62" stroke="#6f9dd9" />
        <path d="M30 17H66L80 31V84H30Z" fill={paint("nickel")} stroke="#6d97ca" strokeWidth="1.4" />
        <path d="M30 17H66L80 31V83H30Z" fill={pearl} stroke="#c4dffa" />
        <path d="M66 17V29Q66 32 69 32H80Z" fill="#8ba7c7" stroke="#7594bd" />
        <path
          d="M36 40H73M36 47H73M36 54H73M36 61H65M36 68H58"
          stroke="#597798"
          strokeWidth="2.1"
          opacity=".74"
        />
      </g>
      <path d="M54 55L67 68" stroke={metal} strokeWidth="11" />
      <path d="M62 61L80 79" stroke="url(#il-art-handle)" strokeWidth="12" />
      <path d="M65 61L82 78" stroke="#acc3e2" opacity=".65" strokeWidth="1.8" />
      <circle
        cx="38"
        cy="38"
        r="23.8"
        fill="url(#il-art-lens)"
        stroke="#16335d"
        strokeOpacity=".7"
        strokeWidth="8"
      />
      <circle cx="38" cy="38" r="23.8" stroke={metal} strokeWidth="6.2" />
      <path d="M14 40A24 24 0 0 1 53 19" stroke={gleam} strokeWidth="1.8" />
      <path d="M22 36Q23 24 34 22" stroke="#fff" strokeWidth="3" opacity=".62" />
      <path d="M22 52Q35 64 51 54" stroke="#cee5ff" strokeWidth="1.1" />
    </g>
  );
}

function Archive() {
  return (
    <g style={lift} strokeWidth=".8">
      {(["spine1", "spine2", "spine3"] as const).map((color, i) => (
        <g key={color} transform={"translate(" + (11 + 21 * i) + " " + (9 + 2.7 * i) + ")"}>
          <path d="M0 14L17 1L34 3L17 18Z" fill={paint(color)} />
          <path d="M3 15L18 3L31 4L16 17Z" fill={gleam} />
          <path d="M7 15L21 4M12 16L26 5" stroke="#b4d6eb" />
          <path d="M18 17L35 3V56L18 71Z" fill={["#0b4793", "#106ab6", "#2185d3"][i]} />
          <path d="M0 14L18 17V71L3 69Q0 69 0 65Z" fill={paint(color)} stroke="#9ddafe" strokeOpacity=".34" />
          <path d="M2.6 23L14 25M2.6 27L14 29M2.6 31L14 33" stroke="#d9f2ff" strokeWidth="1.6" />
          <ellipse
            cx="9.3"
            cy="59"
            rx="4.3"
            ry="4.5"
            stroke="#cff6ff"
            strokeOpacity=".8"
            fill="#074f86"
            fillOpacity=".42"
            strokeWidth="1.4"
          />
          <path d="M17 18V69" stroke="#e6ffff" opacity=".42" />
        </g>
      ))}
    </g>
  );
}

function Book() {
  return (
    <g style={warm}>
      <path
        d="M9 27Q30 23 48 32Q66 23 87 27V74Q62 72 48 79Q34 72 9 74Z"
        fill="#ffbf75"
        stroke="#be5d19"
        strokeWidth="1.3"
      />
      {[false, true].map((mirror) => (
        <g key={String(mirror)} transform={mirror ? "translate(96 0) scale(-1 1)" : undefined}>
          <path d="M12 26Q30 22 48 31V75Q32 66 12 70Z" fill="#e6ad6c" stroke="#b86023" />
          <path
            d="M15 21Q32 18 48 28V73Q32 64 15 67Z"
            fill={paint("study")}
            stroke="#fff6cf"
            strokeWidth=".7"
          />
          <path d="M44 26L48 28V73L44 71Z" fill="#c27546" opacity=".22" />
          <path
            d="M21 33Q31 31 41 35M21 40Q31 38 41 42M21 47Q31 45 41 49M21 54Q31 52 41 56"
            stroke="#b2743b"
            strokeOpacity=".7"
            strokeWidth="1.7"
          />
        </g>
      ))}
      <path d="M48 28V73" stroke="#ae622c" strokeWidth="1.2" opacity=".58" />
    </g>
  );
}

function Scan() {
  return (
    <g style={lift}>
      <path
        d="M15 30V20Q15 15 20 15H30M66 15H76Q81 15 81 20V30M81 66V76Q81 81 76 81H66M30 81H20Q15 81 15 76V66"
        stroke={paint("rays")}
        strokeWidth="4"
      />
      <path
        d="M27 27Q27 21 33 21H54L69 36V69Q69 75 63 75H33Q27 75 27 69Z"
        fill={paint("lavender")}
        stroke="#e3dfff"
        strokeWidth="1.3"
      />
      <path d="M54 21V32Q54 37 59 37H69Z" fill="#8274c2" stroke="#b597ed" />
      <path
        d="M35 34H45M35 38H45M35 46H61M35 54H61M35 62H55"
        stroke="#574693"
        opacity=".69"
        strokeWidth="2.7"
      />
      <path d="M13 51H83" stroke="#ce61ff" strokeWidth="8" style={{ filter: "blur(3.5px)" }} />
      <path d="M13 51H83" stroke="#e897ff" strokeWidth="2.9" />
      <path d="M13 50.5H83" stroke="#ffe9ff" strokeWidth="1.3" />
    </g>
  );
}

function Agents() {
  return (
    <g style={lift}>
      <g stroke={paint("rays")} strokeWidth="1.8" opacity=".93">
        <path d="M18 33L43 18L66 28M18 33V63L43 77L66 66M18 33L43 48L18 63M43 18V77M43 48L66 28M43 48L66 66" />
      </g>
      {[
        [18, 33],
        [43, 18],
        [18, 63],
        [43, 77],
      ].map(([x, y]) => (
        <Orb key={x + "-" + y} x={x} y={y} r={5.6} shade="violet" />
      ))}
      {[28, 66].map((y) => (
        <g key={y} transform={"translate(71 " + y + ")"}>
          <path d="M0-12V12M-12 0H12M-8-8L8 8M-8 8L8-8" stroke="#bfc6ff" strokeWidth="2.2" />
          <circle r="6.7" fill="#403d9b" />
          <Orb x={0} y={0} r={4.5} shade="violet" />
        </g>
      ))}
      <circle cx="43" cy="48" r="15.6" fill="#5a63d4" stroke={paint("indigo")} strokeWidth="1.6" />
      <path d="M34.5 54L39.5 41.6H41L46 54M36.2 50H44M51 42V54" stroke="#fcfaff" strokeWidth="2.9" />
    </g>
  );
}

function Design() {
  // Two staggered hexagons around a saddle, with the surface above the rear edges.
  const ring = "M14 28L48 13L82 28V68L48 84L14 68Z";
  return (
    <g className="launch-relief">
      <g stroke="#487bb3" strokeWidth="1.45">
        <path d={ring} opacity=".78" />
        <path
          d="M14 48L48 33L82 48L48 64ZM14 28L48 43L82 28M14 68L48 54L82 68M48 13V84M31 20V75M65 20V75"
          strokeOpacity=".57"
        />
      </g>
      {[
        [14, 28],
        [31, 20],
        [48, 13],
        [65, 20],
        [82, 28],
        [14, 48],
        [82, 48],
        [14, 68],
        [31, 76],
        [48, 84],
        [65, 76],
        [82, 68],
      ].map(([x, y]) => (
        <circle
          key={x + "-" + y}
          cx={x}
          cy={y}
          r={x === 31 || x === 65 ? 2.7 : 3.6}
          fill="#497fb8"
          stroke="#96cceb"
          strokeWidth="1"
        />
      ))}
      <path
        d="M14 48C32 44 34 34 44 21C54 33 67 38 82 40C66 43 62 57 50 69C40 57 29 54 14 48Z"
        fill="url(#il-art-sail)"
        stroke="#478bdd"
        strokeWidth=".8"
      />
      <path d="M14 48Q46 57 82 40Q68 44 50 69Q36 55 14 48Z" fill={paint("mesh")} fillOpacity=".64" />
      <path
        d="M26 51Q41 49 53 30M39 59Q53 49 66 36M34 32Q46 43 67 50M24 42Q42 48 58 60"
        stroke="#e3ffff"
        opacity=".44"
        strokeWidth=".7"
      />
      <path d="M14 48Q41 57 82 40" stroke="#eaffff" strokeWidth="1" opacity=".46" />
    </g>
  );
}

function Separator() {
  return (
    <g style={lift}>
      <g transform="translate(27 48) scale(1.44 1.52)">
        <Column fluid />
      </g>
      <g stroke="#d5fffe" strokeWidth="1.6">
        <path
          d="M58 17H72L71 26C88 32 80 48 68 61V80L63 83V61C52 49 41 33 59 26Z"
          fill={paint("turquoise")}
          fillOpacity=".5"
        />
        <path
          d="M50.5 40Q64 43 79 40C78 49 69 56 67 61H63Q53 51 50.5 40"
          fill={paint("water")}
          strokeWidth=".6"
        />
        <ellipse cx="65" cy="41" rx="14" ry="2.4" fill="#88eeed" strokeWidth=".9" />
        <path d="M58 29Q50 32 52 42" strokeWidth="2.4" opacity=".72" />
        <rect x="57" y="13" width="16" height="4.5" rx="1.4" fill={pearl} />
        <rect x="60.5" y="63.5" width="10" height="5" rx="1.2" fill={metal} strokeWidth=".8" />
      </g>
    </g>
  );
}

function Notebook() {
  return (
    <g style={lift}>
      {["#ff916c", "#ffe374", "#58dcbe", "#7ca2f7"].map((color, i) => (
        <rect
          key={color}
          x="74"
          y={18 + i * 14}
          width="10"
          height="16"
          rx="3"
          fill={color}
          stroke="#163a59"
          strokeWidth="1"
        />
      ))}
      <rect
        x="15"
        y="11"
        width="63"
        height="73"
        rx="7"
        fill={paint("notebook")}
        stroke="#bde8ff"
        strokeWidth="1.2"
      />
      <path d="M28 11V84H21Q15 84 15 78V17Q15 11 21 11Z" fill="#183359" fillOpacity=".82" />
      <path d="M28 12V83" stroke="#fff" opacity=".34" />
      <rect x="36" y="25" width="32" height="22" rx="3" fill="#1f59a7" opacity=".65" />
      <rect x="36" y="24" width="32" height="20.5" rx="3" fill={pearl} stroke="#e3ffff" strokeWidth=".9" />
      <path d="M40 30H64M40 34H64M40 38H56" stroke="#5b93bf" strokeWidth="1.35" />
      {[27, 48, 69].map((y) => (
        <g key={y}>
          <circle cx="21" cy={y} r="4" fill="#162f59" />
          <rect
            x="9"
            y={y - 2.4}
            width="14"
            height="5"
            rx="2.5"
            fill={metal}
            stroke="#0d2d50"
            strokeWidth=".7"
          />
        </g>
      ))}
    </g>
  );
}

function Settings() {
  return (
    <g transform="translate(48 48)">
      <circle cy="1.5" r="41" fill="#47484c" opacity=".4" />
      <circle r="40.5" fill={paint("steel")} />
      <circle r="39" fill="url(#il-art-motor)" />
      <circle
        r="34"
        fill="none"
        stroke="#adafb2"
        strokeWidth="6"
        strokeDasharray="1.94 2.51"
        strokeLinecap="butt"
      />
      <circle r="31" fill="none" stroke="#bcbec1" strokeWidth="3.4" />
      <circle
        r="27"
        fill="none"
        stroke="#93969c"
        strokeWidth="4.2"
        strokeDasharray="1.2 2.334"
        strokeLinecap="butt"
      />
      <g style={{ filter: "drop-shadow(0 1.5px 1px #0009)" }}>
        <circle r="24" fill="none" stroke={paint("steel")} strokeWidth="5.4" />
        <circle r="21.4" fill="none" stroke="#f4f4f6" strokeOpacity=".56" strokeWidth="1" />
        {[0, 120, 240].map((angle) => (
          <path
            key={angle}
            transform={"rotate(" + angle + ")"}
            d="M0-3.5Q18-2 31-4.3L31 4.3Q19 2 0 3.5Z"
            fill={paint("steel")}
            stroke="#a6abb0"
            strokeWidth=".9"
          />
        ))}
        <circle r="6" fill={paint("steel")} stroke="#e9e9eb" strokeWidth=".75" />
        <circle r="3" fill="#404046" />
        <circle r="1.3" fill="#b9babd" />
      </g>
    </g>
  );
}

function artwork(id: string, fallback: IconName) {
  switch (id) {
    case "calculator":
      return (
        <>
          <Grid />
          <g style={warm} stroke="#fff2bc" strokeWidth="1.8">
            <path d="M48 87V9M44 14L48 9L52 14M10 48H87M82 44L87 48L82 52" opacity=".91" />
            <path d="M17 82C24 50 35 48 48 48S73 44 80 14" stroke="#fff0bf" strokeWidth="4.4" />
          </g>
        </>
      );
    case "data":
      return (
        <g style={lift}>
          {[57, 43, 47, 30].map((y, i) => (
            <rect
              key={y}
              x={16 + i * 17.5}
              y={y}
              width="12.4"
              height={77 - y}
              rx="2.4"
              fill={i % 2 ? paint("barBright") : paint("bar")}
              stroke="#acfdff"
              strokeOpacity=".5"
              strokeWidth=".9"
            />
          ))}
          <path d="M15 79H82" stroke="#a4e2ff" strokeWidth="3.1" />
          <path d="M22 44L39.5 27L57 35L74 17" stroke="#92f1ff" strokeWidth="2.9" />
          {[
            [22, 44],
            [39.5, 27],
            [57, 35],
            [74, 17],
          ].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="4" fill={paint("turquoise")} stroke="#bbfeff" strokeWidth=".8" />
          ))}
        </g>
      );
    case "spectrum":
      return <Spectrum />;
    case "hplc":
      return (
        <g style={lift}>
          <g stroke="#94eaff" strokeWidth="2.3">
            <path d="M11 77C27 77 26 70 33 24Q35 13 37 23C45 65 41 77 64 77" fill="url(#il-art-peak)" />
            <path d="M24 77C50 77 47 71 54 46Q56 38 58 46C64 73 65 77 83 77" fill="url(#il-art-peak)" />
            <path d="M10 77H85" strokeWidth="3" />
          </g>
          <g transform="translate(76 38)">
            <Column />
          </g>
        </g>
      );
    case "structure":
      return <Orbit />;
    case "wavefunction":
      return <Orbital />;
    case "literature":
      return <Lookup />;
    case "reading":
      return <Archive />;
    case "preview":
      return <Book />;
    case "knowledge":
      return (
        <g style={lift}>
          <path
            d="M22 46L43 20L74 40L58 64L30 77ZM22 46L58 64L43 20M30 77L74 40"
            stroke="#a8eaff"
            strokeWidth="3.3"
          />
          {[
            [22, 46, 8],
            [43, 20, 8.3],
            [74, 40, 8.7],
            [30, 77, 7],
            [58, 64, 12.5],
          ].map(([x, y, r]) => (
            <Orb key={x} x={x} y={y} r={r} />
          ))}
        </g>
      );
    case "docx":
      return (
        <g style={lift}>
          {[76, 76, 76, 57, 46].map((w, i) => (
            <rect key={i} x="15" y={20 + i * 11.8} width={w - 11} height="5.4" rx="2.7" fill={frost} />
          ))}
          <path d="M79 61H70C63 61 63 72 70 72H72V82H75V64H77V82H80V61Z" fill={frost} />
        </g>
      );
    case "ocr":
      return <Scan />;
    case "deepresearch":
      return <g style={lift}>
        <circle cx="48" cy="48" r="36.2" stroke={frost} strokeWidth="3.6" fill="#08277740"/>
        <circle cx="48" cy="48" r="32" stroke="#ffffff68" strokeWidth="1.2"/>
        {Array.from({length:24},(_,n)=><path key={n} d={n%6?"M48 18v2.5":"M48 18v6"}
          transform={"rotate("+n*15+" 48 48)"} stroke={gleam} opacity={n%6?.65:1} strokeWidth={n%6?1.5:2.6}/>)}
        <path d="M69 26 55 55 27 70 41 41Z" fill={glass} stroke={pearl} strokeWidth="1.4"/>
        <path d="M69 26 48 48 41 41Z" fill="#ffffff"/>
        <path d="M69 26 55 55 48 48Z" fill="#d9fcff"/>
        <path d="M27 70 48 48 55 55Z" fill="#2768cb"/>
        <circle cx="48" cy="48" r="5" fill={pearl} stroke="#0760ba" strokeWidth="1.2"/>
        <path d="M74 9Q75 20 85 21Q75 22 74 32Q73 22 63 21Q73 20 74 9Z" fill="#fff"/>
      </g>;
    case "research":
      return <Agents />;
    case "experiment":
      return (
        <g style={lift}>
          <g stroke="#b0f6ff" strokeWidth="2.2">
            <path d="M48 48H70M68 24H66Q61 24 61 30V41Q61 48 54 48Q61 48 61 55V66Q61 72 67 72H70M77 31V40M77 56V65" />
          </g>
          {[18, 41, 64].map((y) => (
            <rect key={y} x="70" y={y} width="13.5" height="13.5" rx="3.6" fill={frost} stroke="#d9ffff" />
          ))}
          <g transform="translate(34 49) scale(1 1.14)">
            <Flask />
          </g>
        </g>
      );
    case "design":
      return <Design />;
    case "separate":
      return <Separator />;
    case "optimization":
      return (
        <g style={lift}>
          <path d="M15 18V77H81M15 69C31 69 29 25 48 25S64 69 81 69" stroke="#9dfdf8" strokeWidth="2.35" />
          <path d="M48 18V76" stroke="#d2fffc" strokeWidth="1.35" strokeDasharray="2.2 4.6" />
          <path d="M21 65L43 45L55 55L81 24M71 27L81 24L79 35" stroke="#b1fff8" strokeWidth="3.5" />
        </g>
      );
    case "reaction":
      return (
        <g style={lift}>
          <g transform="translate(35 39) scale(.86 .91)">
            <Flask blue />
          </g>
          <circle cx="63" cy="36" r="18.5" fill={pearl} />
          <path d="M63 25V36L69 42" stroke="#1b4280" strokeWidth="3.2" />
          <path d="M20 76H80M74 70L80 76L74 82" stroke="#badcff" strokeWidth="2.6" />
          <Orb x={21} y={76} r={5.4} shade="ice" />
          <Orb x={48} y={76} r={5.4} shade="ice" />
        </g>
      );
    case "draw":
      return (
        <g style={lift}>
          <path d="M48 14L77 31V65L48 82L19 65V31Z" stroke="#d7faff" strokeWidth="3" />
          <path
            d="M52 24L68 33M68 63L52 72M26 56V40M36 48H63M57 42L63 48L57 54"
            stroke="#d5f8ff"
            strokeWidth="2"
          />
          {[
            [48, 15],
            [77, 31],
            [77, 65],
            [48, 81],
            [19, 65],
            [19, 31],
          ].map(([x, y]) => (
            <Orb key={x + "-" + y} x={x} y={y} shade="ice" r={5.7} />
          ))}
        </g>
      );
    case "model":
      return (
        <g style={lift}>
          <g stroke="#a5f9ff" strokeWidth="2">
            <path d="M48 49V11M43 16L48 11L53 16M48 49L11 71M12 64L11 71L18 73M48 49L85 71M84 64L85 71L78 73" />
            <path
              strokeDasharray="2 3"
              opacity=".74"
              strokeWidth="1.1"
              d="M48 23L75 33V63L48 78L22 63V33ZM22 33L75 63M22 63L75 33"
            />
            <path d="M22 34L48 48L74 33M48 48V77" strokeWidth="4.2" />
          </g>
          {[
            [23, 34, 7],
            [74, 33, 7.6],
            [48, 77, 7.6],
            [48, 48, 12.5],
          ].map(([x, y, r]) => (
            <Orb key={y} x={x} y={y} r={r} shade="aqua" />
          ))}
        </g>
      );
    case "project":
      return <Notebook />;
    case "terminal":
      return (
        <g>
          <rect x="2.2" y="2.2" width="91.6" height="91.6" rx="21.2" fill="#030304" stroke="#313335" />
          <rect x="9" y="9" width="78" height="78" rx="14.5" fill={paint("display")} />
          <g style={{ filter: "drop-shadow(0 1.6px 1px #000a)" }} strokeWidth="2.9">
            <path d="M20 20L31 26L20 33M36 36H47" stroke="#f6f8fa" />
            <path d="M55 59H79M73 53L79 59L73 65" stroke="#e1e6eb" />
            <path d="M79 73H55M61 67L55 73L61 79" stroke="#abb0bd" />
          </g>
        </g>
      );
    case "settings":
      return <Settings />;
    default:
      return (
        <g transform="translate(20 20)" color="#205cb6">
          <Icon name={fallback} size={56} />
        </g>
      );
  }
}

export const LaunchIcon = memo(function LaunchIcon({ id, icon }: { id: string; icon: IconName }) {
  const colors = Object.hasOwn(plates, id) ? plates[id as keyof typeof plates] : ["#fcfdff", "#dae4f0"];
  return (
    <span
      className="launch-icon"
      data-base={id}
      aria-hidden="true"
      style={{ backgroundImage: "linear-gradient(178deg," + colors.join(",") + ")" }}
    >
      <svg viewBox="0 0 96 96" fill="none" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {artwork(id, icon)}
      </svg>
    </span>
  );
});
