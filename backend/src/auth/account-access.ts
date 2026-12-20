
const instructorEmail = 'decode.instructor@gmail.com';

export function isInstructorEmail(email: string) {
  return email.trim().toLowerCase() === instructorEmail;
}

// The database role determines instructor access.
// Only accounts explicitly assigned INSTRUCTOR are returned as instructors.
export function publicAccount<T extends { email: string; role: string }>(user: T) {
  return {
    ...user,
    role: user.role === 'ADMIN' ? 'ADMIN' as const : user.role === 'INSTRUCTOR'
      ? 'INSTRUCTOR' as const
      : 'STUDENT' as const,
  };
}
