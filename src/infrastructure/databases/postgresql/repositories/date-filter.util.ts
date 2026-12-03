export function toInclusiveEndDate(endDate: Date | string): Date {
  const end = new Date(endDate)
  if (
    end.getUTCHours() === 0 &&
    end.getUTCMinutes() === 0 &&
    end.getUTCSeconds() === 0 &&
    end.getUTCMilliseconds() === 0
  ) {
    end.setUTCHours(23, 59, 59, 999)
  }
  return end
}
