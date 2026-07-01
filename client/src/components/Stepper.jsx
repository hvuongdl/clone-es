export default function Stepper({ steps, current }) {
  return (
    <div className="stepper">
      {steps.map((label, i) => (
        <div key={label} style={{ display: 'flex', alignItems: 'center' }}>
          <div
            className={`stepper-step ${i === current ? 'active' : ''} ${i < current ? 'completed' : ''}`}
          >
            <span className="step-number">
              {i < current ? '✓' : i + 1}
            </span>
            <span>{label}</span>
          </div>
          {i < steps.length - 1 && (
            <div className={`stepper-line ${i < current ? 'completed' : ''}`} />
          )}
        </div>
      ))}
    </div>
  );
}
