export type Priority = 'low' | 'medium' | 'high';

export type DeadlineStatus = 'overdue' | 'due_soon' | 'safe' | 'completed';

export type AssignmentFilter = 'all' | 'pending' | 'completed';

export interface StudentUser {
  uid: string;
  name: string;
  email: string;
  emailVerified: boolean;
  authProvider: 'password' | 'google';
}

export interface Assignment {
  id: string;
  userId: string;
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  priority: Priority;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AssignmentFormInput {
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  priority: Priority;
}

export interface AssignmentFormErrors {
  subject?: string;
  title?: string;
  description?: string;
  dueDate?: string;
  priority?: string;
}

export interface AuthFormErrors {
  name?: string;
  email?: string;
  password?: string;
  captcha?: string;
  resetEmail?: string;
}

export interface StudyPlanTask {
  assignmentTitle: string;
  subject: string;
  duration: string;
  tip: string;
}

export interface StudyPlanDay {
  day: string;
  dateLabel: string;
  focus: string;
  tasks: StudyPlanTask[];
}

export interface StudyPlanResponse {
  summary: string;
  days: StudyPlanDay[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}
