// Generated from settings.json by `bun run build`; edit settings.json.
import { parseDeclared } from "../kit/core/declared";

const SOURCE =
	'{"settings":{"tell":{"type":"choice","title":"When agents\' programs keep the Mac overloaded","about":"Whether a session hears that its programs overload the Mac. The record is kept either way.","default":"nobody","choices":[{"value":"nobody","label":"Only record it","means":"Nobody is told. The record shows afterwards what happened."},{"value":"main","label":"Have the main agent ask me","means":"The main agent of the session that uses the most is told, tells you what is running and why, and asks what to do. Its work goes on unchanged until you answer. A notification names the session. At most once an hour per session."}]}}}';

export const declared = parseDeclared(SOURCE);
