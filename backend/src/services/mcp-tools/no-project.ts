/** What a tool answers when it can't tell which project it is about. */
export function noProject(projectId?: string): string {
  return projectId
    ? `There is no project with the id "${projectId}".`
    : "The folder of this session belongs to no Adjutant project. Pass a projectId, or run " +
        "`adjutant init` in the project's folder and start a new session.";
}
