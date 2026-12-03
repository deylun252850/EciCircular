import { useEffect, useRef, useState } from 'react';
import { Footer } from './components/layout/Footer';
import { Header } from './components/layout/Header';
import { MobileNavigation } from './components/layout/MobileNavigation';
import { agencies, getAgencyRequirement, inferMaterialId } from './data/agencies';
import { deleteDraft, DraftStorageError } from './services/draftService';
import { clearOperationId, getOperationId } from './services/operationIdService';
import { useRequests } from './hooks/useRequests';
import { loadCurrentReceipt } from './services/storageService';
import { useScanner } from './hooks/useScanner';
import { useRealtimeDetection } from './hooks/useRealtimeDetection';
import { AgenciesPage } from './pages/AgenciesPage';
import { CreateRequestPage } from './pages/CreateRequestPage';
import { GuidePage } from './pages/GuidePage';
import { HomePage } from './pages/HomePage';
import { ReceiptPage } from './pages/ReceiptPage';
import { RequestsPage } from './pages/RequestsPage';
import { ScannerPage } from './pages/ScannerPage';
import type { Agency } from './data/agencies';
import type { RecyclingRequest, RequestFormValues, View } from './types';

const emptyForm: RequestFormValues = {
  material: '', materialId: '', fullName: '', phone: '',
  quantityKg: '5', agencyId: '', notes: '', photoUrl: '',
};

export default function App() {
  const [view, setView] = useState<View>('home');
  const [returnToRequest, setReturnToRequest] = useState(false);
  const [formValues, setFormValues] = useState<RequestFormValues>(emptyForm);
  const [receipt, setReceipt] = useState<RecyclingRequest | null>(null);
  const [draftCleanupWarning, setDraftCleanupWarning] = useState('');
  const pendingRequestRef = useRef<RecyclingRequest | null>(null);
  const pendingRequestKeyRef = useRef<string | null>(null);
  const operationIdRef = useRef<string | null>(null);
  const { requests, addRequest, deleteRequest, clearRequests, storageError } = useRequests();
  const scanner = useScanner();
  const realtimeDetection = useRealtimeDetection(scanner.videoRef, scanner.cameraActive);

  useEffect(() => {
    if (view !== 'scanner') {
      scanner.stopCamera();
      scanner.cancelAnalysis();
      realtimeDetection.stop();
    }
  }, [view, scanner.stopCamera, scanner.cancelAnalysis, realtimeDetection.stop]);

  useEffect(() => {
    let active = true;
    void loadCurrentReceipt().then((persistedReceipt) => {
      if (active && persistedReceipt) {
        setReceipt(persistedReceipt);
        setView('receipt');
      }
    }).catch(() => {
      // Keeping the app usable is preferable when a temporary receipt grant fails.
    });
    return () => { active = false; };
  }, []);

  const createFromAnalysis = () => {
    if (!scanner.analysis || scanner.analysis.status !== 'identified' || !scanner.analysis.material) return;
    setReturnToRequest(false);
    const materialText = `${scanner.analysis.material} — ${scanner.analysis.specific || scanner.analysis.object || 'Residuo'}`;
    setFormValues({
      ...emptyForm,
      material: materialText,
      materialId: inferMaterialId(materialText) || '',
      analysisMaterialId: inferMaterialId(materialText) || '',
      originalMaterial: materialText,
      quantityKg: '5', agencyId: '',
      notes: `Estado: ${scanner.analysis.visibleCondition || 'Visible'}. Preparado según guía de EcoCircular.`,
      photoUrl: scanner.image ?? '',
    });
    setView('create-request');
  };

  const createFromAgency = (agency: Agency) => {
    setFormValues((current) => ({
      ...current,
      agencyId: agency.id,
      material: current.material || agency.materials[0]?.label || '',
      materialId: current.materialId || agency.materials[0]?.materialId || '',
    }));
    setView('create-request');
  };

  const submitRequest = async (values: RequestFormValues) => {
    const agency = agencies.find((item) => item.id === values.agencyId) ?? agencies[0];
    const material = values.material.trim() || 'Material mixto reciclable';
    const quantityKg = values.quantityKg;
    const agencyName = `${agency.name} (${agency.city})`;
    const photoUrl = values.photoUrl || 'https://images.unsplash.com/photo-1532996122724-e3c354a0b15b?auto=format&fit=crop&w=600&q=80';
    const notes = values.notes || 'Sin observaciones adicionales';
    const requirement = getAgencyRequirement(agency, values.materialId);
    const quantityNumber = Number(quantityKg);
    const pricePerKg = requirement?.pricePerKg ?? null;
    const estimatedTotal = pricePerKg === null ? null : Math.round(quantityNumber * pricePerKg * 100) / 100;
    const operationPayload = {
      material,
      quantityKg,
      agencyId: agency.id,
      fullName: values.fullName.trim(),
      phone: values.phone.trim(),
      materialId: values.materialId,
      photoUrl,
      notes,
      classificationOrigin: values.analysisMaterialId ? 'scanner' : 'manual',
    };
    const operationKey = JSON.stringify(operationPayload);
    const operationId = values.operationId || operationIdRef.current || getOperationId(operationPayload);
    operationIdRef.current = operationId;
    values.operationId = operationId;
    let request = pendingRequestRef.current;
    if (!request || pendingRequestKeyRef.current !== operationKey) {
      request = {
        id: `SOL-${crypto.randomUUID()}`,
        date: formatBoliviaDate(new Date()),
        material,
        quantityKg,
        agency: agencyName,
        status: 'Pendiente',
        photoUrl,
        notes,
        fullName: values.fullName,
        phone: values.phone,
        materialId: values.materialId,
        agencyId: agency.id,
        pricePerKg,
        estimatedTotal,
        classificationOrigin: values.analysisMaterialId ? 'scanner' : 'manual',
        operationId,
        originalMaterial: values.originalMaterial,
      };
      pendingRequestRef.current = request;
      pendingRequestKeyRef.current = operationKey;
    }

    try {
      const savedRequest = await addRequest(request);
      let confirmedReceipt = savedRequest;
      try {
        const persistedReceipt = await loadCurrentReceipt();
        if (persistedReceipt) confirmedReceipt = persistedReceipt;
      } catch {
        // The confirmation remains valid even if a subsequent receipt lookup fails.
      }
      pendingRequestRef.current = null;
      pendingRequestKeyRef.current = null;
      operationIdRef.current = null;
      clearOperationId();
      if (values.draftId) {
        try {
          deleteDraft(values.draftId);
        } catch (draftError) {
          if (draftError instanceof DraftStorageError) {
            setDraftCleanupWarning('La solicitud fue confirmada, pero no pudo eliminarse el borrador local. Puedes eliminarlo manualmente.');
            setReceipt(confirmedReceipt);
            setView('receipt');
            return;
          }
          throw draftError;
        }
      }
      setReceipt(confirmedReceipt);
      setView('receipt');
    } catch (error) {
      throw error instanceof Error
        ? new Error(`${error.message} No se confirma el registro; puedes reintentar la misma operación.`)
        : new Error('No se pudo confirmar el registro. Puedes reintentar la misma operación.');
    }
  };

  const showReceipt = (request: RecyclingRequest) => {
    setReceipt(request);
    setView('receipt');
  };

  const useScannerPhotoForRequest = () => {
    if (!scanner.image) return;
    setFormValues((current) => ({ ...current, photoUrl: scanner.image ?? '' }));
    setReturnToRequest(false);
    setView('create-request');
  };

  return <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
    <Header view={view} requestCount={requests.length} onNavigate={setView} />
    <main className="flex-1 pb-20 md:pb-0">
      {view === 'home' && <HomePage onNavigate={setView} />}
      {view === 'scanner' && <ScannerPage
        videoRef={scanner.videoRef}
        image={scanner.image}
        analysis={scanner.analysis}
        cameraActive={scanner.cameraActive}
        cameraError={scanner.cameraError}
        analysisError={scanner.analysisError}
        fileError={scanner.fileError}
        imageValidation={scanner.imageValidation}
        validationMessage={scanner.validationMessage}
        canUsePhotoForRequest={returnToRequest}
        analyzing={scanner.analyzing}
        onStartCamera={scanner.startCamera}
        onStopCamera={scanner.stopCamera}
        onCapture={scanner.capturePhoto}
        onImageFile={(file) => void scanner.selectImageFile(file)}
        onUsePhotoForRequest={useScannerPhotoForRequest}
        onSelectSample={scanner.selectSample}
        onAnalyze={() => void scanner.analyze()}
        onCancelAnalysis={() => scanner.cancelAnalysis(true)}
        onCreateRequest={createFromAnalysis}
        realtimeDetections={realtimeDetection.detections}
        realtimeLoading={realtimeDetection.loading}
        realtimeEnabled={realtimeDetection.enabled}
        realtimeError={realtimeDetection.error}
        onToggleRealtime={realtimeDetection.toggle}
      />}
      {view === 'agencies' && <AgenciesPage onSelectAgency={createFromAgency} />}
      {view === 'guide' && <GuidePage />}
      {view === 'requests' && <RequestsPage requests={requests} storageError={storageError} onNewRequest={() => setView('create-request')} onViewReceipt={showReceipt} onDeleteRequest={deleteRequest} onClearRequests={clearRequests} />}
      {view === 'create-request' && <CreateRequestPage initialValues={formValues} onSubmit={submitRequest} onBack={() => setView('agencies')} onGoToScanner={(values) => { setFormValues(values); setReturnToRequest(true); setView('scanner'); }} />}
      {view === 'receipt' && receipt && (
        <>
          {draftCleanupWarning && <p role="status" className="mx-auto mt-4 max-w-3xl rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{draftCleanupWarning}</p>}
          <ReceiptPage
            request={receipt}
            onViewHistory={() => setView('requests')}
            onGoHome={() => setView('home')}
          />
        </>
      )}
    </main>
    <Footer onNavigate={setView} />
    <MobileNavigation view={view} requestCount={requests.length} onNavigate={setView} />
  </div>;
}

function formatBoliviaDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day} ${value.hour}:${value.minute}`;
}
