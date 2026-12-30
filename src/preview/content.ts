import { CANVAS_URL, LOCAL_PREVIEW } from "../constants"
import { watchCourseSettings } from "../content/course-settings"

// Chrome host match patterns don't distinguish ports.
if (LOCAL_PREVIEW && location.origin === CANVAS_URL) watchCourseSettings()
