import { useState } from 'react';
import Stepper from './components/Stepper';
import ConnectForm from './components/ConnectForm';
import IndexSelector from './components/IndexSelector';
import PreviewPanel from './components/PreviewPanel';
import CloneExecutor from './components/CloneExecutor';

const STEPS = ['Connect', 'Select Indices', 'Preview', 'Clone'];

export default function App() {
  const [currentStep, setCurrentStep] = useState(0);
  const [_connection, setConnection] = useState(null);
  const [selectedIndices, setSelectedIndices] = useState([]);
  const [cloneMode, setCloneMode] = useState('full');
  const [renameConfig, setRenameConfig] = useState(null);
  const [_previews, setPreviews] = useState(null);
  const [cloneResults, setCloneResults] = useState(null);

  const handleConnect = (conn) => {
    setConnection(conn);
    setCurrentStep(1);
  };

  const handleSelectIndices = (indices, mode, rename) => {
    setSelectedIndices(indices);
    setCloneMode(mode);
    setRenameConfig(rename);
    setCurrentStep(2);
  };

  const handlePreviewDone = (data) => {
    setPreviews(data);
    setCurrentStep(3);
  };

  const handleCloneDone = (results) => {
    setCloneResults(results);
  };

  const handleReset = () => {
    setCurrentStep(0);
    setConnection(null);
    setSelectedIndices([]);
    setCloneMode('full');
    setRenameConfig(null);
    setPreviews(null);
    setCloneResults(null);
  };

  const goBack = () => {
    if (currentStep > 0) setCurrentStep(currentStep - 1);
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>⚡ Clone ES</h1>
        <p>Clone Elasticsearch indices &amp; data from cloud to local</p>
      </header>

      <Stepper steps={STEPS} current={currentStep} />

      <div className="fade-in" key={currentStep}>
        {currentStep === 0 && (
          <ConnectForm onConnect={handleConnect} />
        )}
        {currentStep === 1 && (
          <IndexSelector
            credentials={_connection?.credentials}
            onSelect={handleSelectIndices}
            onBack={goBack}
          />
        )}
        {currentStep === 2 && (
          <PreviewPanel
            credentials={_connection?.credentials}
            indices={selectedIndices}
            mode={cloneMode}
            renameConfig={renameConfig}
            onConfirm={handlePreviewDone}
            onBack={goBack}
          />
        )}
        {currentStep === 3 && (
          <CloneExecutor
            credentials={_connection?.credentials}
            indices={selectedIndices}
            mode={cloneMode}
            renameConfig={renameConfig}
            results={cloneResults}
            onDone={handleCloneDone}
            onReset={handleReset}
          />
        )}
      </div>
    </div>
  );
}
