/** Mock API responses for the prototype. */
export interface DeanProfile {
  id: string
  name: string
  email: string
  department: string
}

export interface StudentCase {
  id: string
  studentName: string
  studentId: string
  status: "open" | "pending" | "resolved"
  summary: string
  createdAt: string
}

// --- Stub implementations ---

export async function getCurrentDean(): Promise<DeanProfile> {
  return {
    id: "stub-1",
    name: "Dean Stub",
    email: "dean@unity.edu",
    department: "Academic Affairs",
  }
}

export async function getCasesForStudent(studentId: string): Promise<StudentCase[]> {
  return [
    {
      id: "case-1",
      studentName: "Student Stub",
      studentId,
      status: "open",
      summary: "Stub case for development",
      createdAt: new Date().toISOString(),
    },
  ]
}
