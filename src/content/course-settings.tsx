import { render } from "solid-js/web"
import { GradingAccess } from "../components/GradingAccess"

export function watchCourseSettings() {
  let current: { root: HTMLElement; dispose: () => void; course: number } | undefined
  function mount() {
    const course = Number(location.pathname.match(/^\/courses\/(\d+)\/(?:settings|details)\/?$/)?.[1])
    const anchor = document.getElementById("course_status") || document.getElementById("right-side")
    if (
      current &&
      current.course === course &&
      current.root.parentElement === anchor &&
      current.root.isConnected
    )
      return
    if (current) {
      current.dispose()
      current.root.remove()
      current = undefined
    }
    if (!course || !anchor) return
    const root = document.createElement("div")
    root.id = "ueu-dean-course-access"
    if (anchor.id === "course_status") anchor.append(root)
    else anchor.prepend(root)
    const shadow = root.attachShadow({ mode: "open" })
    current = { course, root, dispose: render(() => <GradingAccess course={course} />, shadow) }
  }
  mount()
  const observer = new MutationObserver(mount)
  observer.observe(document.body, { childList: true, subtree: true })
  window.addEventListener("popstate", mount)
  return () => {
    observer.disconnect()
    window.removeEventListener("popstate", mount)
    current?.dispose()
    current?.root.remove()
  }
}
