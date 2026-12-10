/** Errors the Tag Manager tools turn into plain messages (specs/0021). */
type TagManagerErrorCode =
  | "tag_manager_reconnect_required"
  | "tag_manager_api_disabled"
  | "tag_manager_access_denied"
  | "tag_manager_no_container"
  | "tag_manager_unavailable";

export const TAG_MANAGER_RECONNECT_MESSAGE =
  "Reconnect Google Analytics to allow Tag Manager: Settings, then Integrations, then connect Google Analytics again and tick the Tag Manager permission. Google Analytics itself keeps working without it.";

export class TagManagerError extends Error {
  constructor(
    public readonly code: TagManagerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TagManagerError";
  }
}
