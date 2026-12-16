// Generated from settings.json by `bun run build`; edit settings.json.
import { parseDeclared } from "../kit/core/declared";

const SOURCE =
	'{"settings":{"mcp_session_servers":{"type":"text","title":"MCP servers told the session\'s ids","about":"In omp: the MCP servers whose tool calls carry the calling session\'s id and its top-level session\'s id, as the arguments ai.omp/sessionID and ai.omp/rootSessionID. Their names as omp configures them (a plugin\'s server is plugin:server), separated by commas; none by default.","default":""}}}';

export const declared = parseDeclared(SOURCE);
