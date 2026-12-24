interface StepTitleProps {
  id: string
  number: number
  text: string
}

/** Heading of one setup step, with its number on a gold coin. */
export function StepTitle({ id, number, text }: StepTitleProps) {
  return (
    <h2 className="step-title" id={id}>
      <span className="step-title__coin" aria-hidden="true">
        {number}
      </span>
      {text}
    </h2>
  )
}
