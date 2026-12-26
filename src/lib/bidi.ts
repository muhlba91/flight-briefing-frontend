// Hebrew, Arabic and the other scripts written from right to left, and the direction controls
const RIGHT_TO_LEFT =
  /[\u0590-\u08FF\u200F\u202A-\u202E\u2066-\u2069\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

const ISOLATE_CONTROLS = /[\u2066-\u2069]/g;
const CLOSING_CONTROL = "\u2069";

// drops a closing control without an opening one and closes what is left open, so that the isolate
// controls of a text do not end the isolate around it early or outlast it. The isolates of names which
// a text holds stay
function balanceIsolates(text: string): string {
  let open = 0;
  const kept = text.replace(ISOLATE_CONTROLS, (control) => {
    if (control !== CLOSING_CONTROL) {
      open += 1;
    } else if (open === 0) {
      return "";
    } else {
      open -= 1;
    }
    return control;
  });
  return kept + CLOSING_CONTROL.repeat(open);
}

// for a name inside a plain string, which cannot hold a <bdi>: the isolate characters keep its
// direction from reordering the words around it. Other text stays as it is
export function isolate(text: string): string {
  return RIGHT_TO_LEFT.test(text) ? `\u2068${balanceIsolates(text)}${CLOSING_CONTROL}` : text;
}
