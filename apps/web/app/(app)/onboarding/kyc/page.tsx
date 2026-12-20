'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Camera,
  Check,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Fingerprint,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react';
import { ApiError } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, ErrorState, Field, Input, LoadingState, Select } from '@/components/ui';
import { titleCase } from '@/lib/format';
import {
  SELFIE_MAX_INPUT_BYTES,
  fileToSelfieBase64,
  videoFrameToSelfieBase64,
} from '@/lib/selfie';

type Step = 'intro' | 'location' | 'details' | 'biometrics' | 'result';
type IdType = 'BVN' | 'NIN';

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT - Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
];

const ID_META: Record<IdType, { label: string; short: string; hint: string; placeholder: string }> = {
  BVN: {
    label: 'Bank Verification Number',
    short: 'BVN',
    hint: 'Dial *565*0# on the phone linked to your bank account to see your BVN.',
    placeholder: 'e.g. 22222222222',
  },
  NIN: {
    label: 'National Identification Number',
    short: 'NIN',
    hint: 'Your 11-digit National Identification Number (NIN).',
    placeholder: 'e.g. 70123456789',
  },
};

export default function KycPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [step, setStep] = useState<Step>('intro');
  const [country, setCountry] = useState('NG');
  const [stateOfResidence, setStateOfResidence] = useState('');
  const [city, setCity] = useState('');
  const [locationError, setLocationError] = useState('');
  const [idType, setIdType] = useState<IdType>('BVN');
  const [idNumber, setIdNumber] = useState('');
  const [idError, setIdError] = useState('');
  const [selfie, setSelfie] = useState<string | null>(null);
  const [selfieError, setSelfieError] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [videoReady, setVideoReady] = useState(false);
  const [result, setResult] = useState<{ status: string; failureReason: string | null; idLast4: string | null; idType: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOpen(false);
    setCameraStarting(false);
    setVideoReady(false);
  }, []);

  useEffect(() => {
    if (!cameraOpen || !streamRef.current || !videoRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => undefined);
  }, [cameraOpen]);

  useEffect(() => stopCamera, [stopCamera]);

  const optionsQuery = useQuery({
    queryKey: ['kyc-options'],
    queryFn: () => api.getKycOptions(),
    enabled: isSignedIn,
  });
  const statusQuery = useQuery({
    queryKey: ['kyc-status'],
    queryFn: () => api.getKycStatus(),
    enabled: isSignedIn,
  });
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.getProfile(),
    enabled: isSignedIn,
  });
  const collectionQuery = useQuery({
    queryKey: ['collection'],
    queryFn: () => api.getCollection(),
    enabled: isSignedIn,
  });

  useEffect(() => {
    const status = statusQuery.data;
    if (!status) return;
    if (status.status === 'VERIFIED' || status.status === 'FAILED') {
      setResult({
        status: status.status,
        failureReason: status.failureReason,
        idLast4: status.idLast4,
        idType: status.idType,
      });
      setStep('result');
    }
  }, [statusQuery.data]);

  useEffect(() => {
    const profile = profileQuery.data;
    if (!profile) return;
    if (profile.verificationCountry) {
      setCountry(profile.verificationCountry.toUpperCase() === 'NG' ? 'NG' : profile.verificationCountry.toUpperCase());
    }
    if (profile.verificationLocation) {
      const [cityPart = '', ...rest] = profile.verificationLocation.split(',');
      const statePart = rest.join(',').trim();
      if (NIGERIAN_STATES.includes(statePart)) {
        setStateOfResidence(statePart);
        setCity(cityPart.trim());
      } else {
        setCity(profile.verificationLocation.trim());
      }
    }
  }, [profileQuery.data]);

  const locationMutation = useMutation({
    mutationFn: async () => {
      if (country !== 'NG') {
        setLocationError('Only Nigeria identity checks are supported right now.');
        throw new Error('Unsupported country.');
      }
      if (!stateOfResidence) {
        setLocationError('Choose your state of residence.');
        throw new Error('Choose your state of residence.');
      }
      if (city.trim().length < 2) {
        setLocationError('Enter your city or town.');
        throw new Error('Enter your city or town.');
      }
      return api.updateProfile({
        verificationCountry: 'NG',
        verificationLocation: `${city.trim()}, ${stateOfResidence}`,
      });
    },
    onSuccess: () => {
      setLocationError('');
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      toast({ title: 'Verification location saved', variant: 'success' });
      setStep('details');
    },
    onError: (error) => {
      setLocationError(error instanceof Error ? error.message : 'Could not save your location.');
    },
  });

  const submit = useMutation({
    mutationFn: () =>
      api.submitKyc({
        idType,
        idNumber: idNumber.trim(),
        selfieImage: selfie as string,
      }),
    onSuccess: (data) => {
      setResult({
        status: data.status,
        failureReason: data.failureReason,
        idLast4: data.idLast4,
        idType: data.idType,
      });
      setStep('result');
      setIdNumber('');
      setSelfie(null);
      void queryClient.invalidateQueries({ queryKey: ['kyc-status'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['collection'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (data.status === 'VERIFIED') {
        toast({ title: 'Identity verified', description: 'Your collection account is being prepared.', variant: 'success' });
      } else {
        toast({ title: 'Verification not passed', description: data.failureReason ? titleCase(data.failureReason) : 'Please try again.', variant: 'error' });
      }
    },
    onError: (error) => {
      const message =
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'Verification could not be completed.';
      toast({ title: 'Verification failed', description: message, variant: 'error' });
    },
  });

  async function startCamera() {
    setSelfieError('');
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera is not available in this browser. Upload a photo instead.');
      return;
    }
    setCameraStarting(true);
    setVideoReady(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setCameraError('Camera permission was denied. Allow camera access or upload a photo instead.');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setCameraError('No camera was found on this device. Upload a photo instead.');
      } else if (name === 'NotReadableError') {
        setCameraError('The camera is busy in another app. Close it and try again, or upload a photo.');
      } else {
        setCameraError('Could not start the camera. Upload a photo instead.');
      }
    } finally {
      setCameraStarting(false);
    }
  }

  function captureSelfie() {
    const video = videoRef.current;
    if (!video) return;
    try {
      const base64 = videoFrameToSelfieBase64(video);
      setSelfie(base64);
      setSelfieError('');
      setCameraError('');
      stopCamera();
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Could not capture the photo. Try again.');
    }
  }

  async function onPickSelfie(file: File | null) {
    setSelfieError('');
    setCameraError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setSelfieError('Choose an image file (JPEG, PNG or WebP).');
      return;
    }
    if (file.size > SELFIE_MAX_INPUT_BYTES) {
      setSelfieError('The image must be 20 MB or smaller.');
      return;
    }
    try {
      const base64 = await fileToSelfieBase64(file);
      if (!base64) {
        setSelfieError('Could not read that image. Try another file.');
        return;
      }
      stopCamera();
      setSelfie(base64);
    } catch {
      setSelfieError('Could not read that image. Use a JPEG, PNG or WebP photo.');
    }
  }

  function validateDetails(): boolean {
    const meta = ID_META[idType];
    if (!/^\d{11}$/.test(idNumber.trim())) {
      setIdError(`Enter your 11-digit ${meta.short}.`);
      return false;
    }
    setIdError('');
    return true;
  }

  if (!isSignedIn) return null;
  if (optionsQuery.isLoading || statusQuery.isLoading) {
    return <LoadingState label="Preparing verification…" />;
  }
  if (optionsQuery.isError) {
    return (
      <ErrorState
        title="Could not load identity options"
        error={optionsQuery.error}
        onRetry={() => void optionsQuery.refetch()}
      />
    );
  }
  const options = optionsQuery.data;
  const name = profileQuery.data?.fullName?.trim() || profileQuery.data?.email?.split('@')[0] || 'there';

  if (step === 'result' && result) {
    const verified = result.status === 'VERIFIED';
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader
          title="Identity Verification"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding', href: '/onboarding' }, { label: 'Verification' }]}
        />
        <Card className="overflow-hidden p-6 text-center sm:p-10">
          <div
            className={`mx-auto grid h-20 w-20 place-items-center rounded-full ${
              verified ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
            }`}
          >
            {verified ? <BadgeCheck className="h-10 w-10" /> : <ShieldCheck className="h-10 w-10" />}
          </div>
          <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">
            {verified ? 'Identity Verified' : 'Verification not passed'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
            {verified
              ? `Thank you, ${name}. Your identity has been confirmed and payouts are now enabled.`
              : result.failureReason === 'LIVENESS_FAILED'
                ? 'We could not confirm your liveness from that selfie. Find good lighting, keep your face in frame and try again.'
                : result.failureReason === 'SELFIE_MISMATCH'
                  ? 'The selfie did not match the identity record. Try again in clear light with your face clearly visible.'
                  : 'We could not verify those details. Check the number and try again, or use the other supported ID type.'}
          </p>
          {result.idType && result.idLast4 ? (
            <p className="mt-4 inline-flex rounded-full bg-slate-100 px-3 py-1 font-mono text-[11px] text-slate-600">
              {result.idType} ending {result.idLast4}
            </p>
          ) : null}

          {verified ? (
            <>
              <div className="mt-7 grid gap-3 text-left sm:grid-cols-3">
                {[
                  { icon: UserCheck, title: 'Identity Verified', body: 'BVN/NIN and liveness matched.' },
                  { icon: LockKeyhole, title: 'Account Restricted', body: 'Only you control your rules.' },
                  { icon: Sparkles, title: 'Secure Transfers Enabled', body: 'Beneficiary payouts are unlocked.' },
                ].map((item) => (
                  <div key={item.title} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5">
                    <item.icon aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
                    <p className="mt-2 text-xs font-semibold text-slate-800">{item.title}</p>
                    <p className="mt-0.5 text-[11px] text-slate-600">{item.body}</p>
                  </div>
                ))}
              </div>
              {collectionQuery.data ? (
                <div className="mt-5 rounded-xl border border-emerald-100 bg-emerald-50/50 p-4 text-left">
                  <p className="text-xs font-medium text-emerald-900">Your collection account is ready</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-emerald-900">
                    {collectionQuery.data.accountNumber}
                  </p>
                  <p className="mt-0.5 text-[11px] text-emerald-700">
                    {collectionQuery.data.bankName} · {collectionQuery.data.accountName}
                  </p>
                </div>
              ) : null}
              <div className="mt-7 flex flex-col justify-center gap-2 sm:flex-row">
                <Link
                  href="/dashboard"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#1C77BE] px-5 text-sm font-medium text-white transition hover:bg-[#165F9C]"
                >
                  Continue to Dashboard <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/onboarding"
                  className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  View setup checklist
                </Link>
              </div>
            </>
          ) : (
            <div className="mt-7 flex flex-col justify-center gap-2 sm:flex-row">
              <Button
                onClick={() => {
                  setResult(null);
                  setStep('details');
                }}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" /> Try again
              </Button>
              <Link
                href="/onboarding"
                className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Back to setup
              </Link>
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (step === 'intro') {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader
          title="Identity Verification"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding', href: '/onboarding' }, { label: 'Verification' }]}
        />
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-[#0B1B29] via-[#112C40] to-[#1A4D6D] px-6 py-10 text-center text-white sm:px-10">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/10">
              <ShieldCheck aria-hidden="true" className="h-8 w-8 text-[#7DC3F8]" />
            </div>
            <h2 className="mt-5 text-2xl font-medium tracking-tight sm:text-3xl">Secure Identity Verification</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-white/65">
              Let&apos;s confirm you&apos;re you. This helps keep your account and every payout safe.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs text-white/70">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1">
                <FileCheck2 className="h-3.5 w-3.5" /> 3–5 minute process
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1">
                <LockKeyhole className="h-3.5 w-3.5" /> Bank-level encryption
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1">
                <BadgeCheck className="h-3.5 w-3.5" /> Data never stored
              </span>
            </div>
          </div>
          <div className="p-6 sm:p-8">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                <div className="grid h-9 w-9 place-items-center rounded-lg bg-sky-50 text-[#1C77BE]">
                  <CreditCard className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-slate-900">Your government ID</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Have your BVN or NIN handy. We only keep the last four digits and the verification result.
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                <div className="grid h-9 w-9 place-items-center rounded-lg bg-sky-50 text-[#1C77BE]">
                  <Fingerprint className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-slate-900">A quick selfie</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Find a well-lit spot, remove glasses or hats, and look straight at the camera.
                </p>
              </div>
            </div>
            <div className="mt-6 flex flex-col-reverse items-center justify-between gap-3 border-t border-slate-100 pt-5 sm:flex-row">
              <p className="text-center text-[11px] text-slate-600 sm:text-left">
                Identity checks are provided by Dojah in sandbox mode.
              </p>
              <Button onClick={() => setStep('location')}>
                Start Verification <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (step === 'location') {
    const unsupported = options?.unsupported ?? [];
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader
          title="Identity Verification"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding', href: '/onboarding' }, { label: 'Verification' }]}
        />
        <Card className="p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#1C77BE]">Step 1 of 3</p>
              <h2 className="mt-1 text-xl font-semibold text-slate-900">Verification region</h2>
              <p className="mt-1 text-sm text-slate-600">
                Choose where your identity is registered. This helps match your ID record.
              </p>
            </div>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-50 text-[#1C77BE]">
              <UserCheck className="h-5 w-5" />
            </span>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Verification region">
            <div
              role="radio"
              aria-checked="true"
              tabIndex={0}
              className="rounded-xl border border-[#2F9BEF] bg-sky-50/60 p-4 ring-2 ring-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                Nigeria Identity <Badge tone="info">Supported</Badge>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Use a BVN or NIN with a liveness selfie checked by Dojah (sandbox).
              </p>
            </div>
            <div
              role="radio"
              aria-checked="false"
              aria-disabled="true"
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-600">
                International ID <Badge tone="neutral">Not supported yet</Badge>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {unsupported.length > 0
                  ? `${unsupported.map((item) => item.label).join(' and ')} checks need a different provider flow. Use BVN or NIN for now.`
                  : 'Passport and driver’s licence checks are not available yet. Use BVN or NIN for now.'}
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <Field label="Country" htmlFor="kyc-country">
              <Select
                id="kyc-country"
                value={country}
                onChange={(event) => {
                  setCountry(event.target.value);
                  setLocationError('');
                }}
              >
                <option value="NG">Nigeria</option>
                {country !== 'NG' ? <option value={country}>{country}</option> : null}
              </Select>
            </Field>
            <Field label="State of residence" htmlFor="kyc-state" error={locationError && !stateOfResidence ? locationError : undefined}>
              <Select
                id="kyc-state"
                value={stateOfResidence}
                onChange={(event) => {
                  setStateOfResidence(event.target.value);
                  setLocationError('');
                }}
              >
                <option value="">Select a state</option>
                {NIGERIAN_STATES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="City or town" htmlFor="kyc-city" className="sm:col-span-2">
              <Input
                id="kyc-city"
                value={city}
                placeholder="e.g. Ikeja"
                onChange={(event) => {
                  setCity(event.target.value);
                  setLocationError('');
                }}
              />
            </Field>
          </div>

          {locationError ? (
            <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {locationError}
            </p>
          ) : null}

          <p className="mt-4 rounded-xl border border-sky-100 bg-sky-50/50 p-3.5 text-[11px] leading-relaxed text-sky-900">
            Only your country and verification location are saved to your profile. This step is
            required before you can start identity verification.
          </p>

          <div className="mt-7 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button variant="outline" disabled={locationMutation.isPending} onClick={() => setStep('intro')}>
              <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
            </Button>
            <Button loading={locationMutation.isPending} onClick={() => locationMutation.mutate()}>
              Save and continue <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (step === 'details') {
    const supported = options?.supported ?? [];
    const unsupported = options?.unsupported ?? [];
    const meta = ID_META[idType];
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader
          title="Identity Verification"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding', href: '/onboarding' }, { label: 'Verification' }]}
        />
        <Card className="p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#1C77BE]">Step 2 of 3</p>
              <h2 className="mt-1 text-xl font-semibold text-slate-900">Verify your identity</h2>
              <p className="mt-1 text-sm text-slate-600">Select an ID type and enter the number exactly as registered.</p>
            </div>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-50 text-[#1C77BE]">
              <CreditCard className="h-5 w-5" />
            </span>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {(['BVN', 'NIN'] as const).map((option) => {
              const supportedOption = supported.some((item) => item.idType === option);
              const item = supported.find((entry) => entry.idType === option);
              return (
                <button
                  key={option}
                  type="button"
                  disabled={!supportedOption}
                  onClick={() => {
                    setIdType(option);
                    setIdError('');
                  }}
                  className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                    idType === option
                      ? 'border-[#2F9BEF] bg-sky-50/60 ring-2 ring-sky-100'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  <span
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${
                      idType === option ? 'bg-[#1C77BE] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {option === 'BVN' ? 'B' : 'N'}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{option}</span>
                    <span className="mt-0.5 block text-xs text-slate-600">
                      {item?.label ?? ID_META[option].label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {unsupported.length > 0 ? (
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs font-medium text-slate-700">International IDs not supported yet</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {unsupported.map((item) => (
                  <span
                    key={item.idType}
                    title={item.reason}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600"
                  >
                    {item.label} <Badge tone="neutral">Unsupported</Badge>
                  </span>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                Passport and driver&apos;s licence checks need a different provider flow. Use BVN or NIN for now.
              </p>
            </div>
          ) : null}

          <div className="mt-6">
            <Field label={`${meta.short} number`} error={idError} hint={meta.hint} htmlFor="kyc-id-number">
              <Input
                id="kyc-id-number"
                value={idNumber}
                onChange={(event) => {
                  setIdNumber(event.target.value.replace(/\D/g, '').slice(0, 11));
                  setIdError('');
                }}
                inputMode="numeric"
                autoComplete="off"
                placeholder={meta.placeholder}
              />
            </Field>
          </div>

          <div className="mt-7 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button variant="outline" onClick={() => setStep('location')}>
              <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
            </Button>
            <Button
              onClick={() => {
                if (validateDetails()) setStep('biometrics');
              }}
            >
              Continue to selfie <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const meta = ID_META[idType];
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Identity Verification"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding', href: '/onboarding' }, { label: 'Verification' }]}
      />
      <Card className="p-6 sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#1C77BE]">Step 3 of 3</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">Liveness selfie</h2>
            <p className="mt-1 text-sm text-slate-600">
              We compare a quick selfie with your {meta.short} record to confirm it&apos;s really you.
            </p>
          </div>
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-50 text-[#1C77BE]">
            <Camera className="h-5 w-5" />
          </span>
        </div>

        <div className="mt-6 grid gap-5 md:grid-cols-[1fr_0.9fr]">
          <div>
            <div className="relative flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50">
              {cameraOpen ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    aria-label="Camera preview"
                    onLoadedMetadata={() => setVideoReady(true)}
                    className="h-[320px] w-full scale-x-[-1] object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2 px-3">
                    <button
                      type="button"
                      disabled={!videoReady}
                      onClick={captureSelfie}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#155A94] px-4 text-xs font-semibold text-white shadow transition hover:bg-[#114A7A] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Camera aria-hidden="true" className="h-4 w-4" /> Capture photo
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="inline-flex h-10 items-center rounded-lg bg-white/95 px-4 text-xs font-medium text-slate-700 shadow hover:bg-white"
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : selfie ? (
                <>
                  <img
                    src={`data:image/jpeg;base64,${selfie}`}
                    alt="Selfie preview"
                    className="h-[280px] w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSelfie(null);
                      setSelfieError('');
                    }}
                    className="absolute bottom-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Retake
                  </button>
                </>
              ) : (
                <div className="p-6 text-center">
                  <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white text-[#1C77BE] shadow-sm">
                    <Camera className="h-6 w-6" />
                  </div>
                  <p className="mt-3 text-sm font-medium text-slate-800">Take a live selfie or upload a photo</p>
                  <p className="mt-1 text-xs text-slate-600">JPEG, PNG or WebP up to 20 MB</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button loading={cameraStarting} onClick={() => void startCamera()}>
                      <Camera aria-hidden="true" className="h-4 w-4" /> Take selfie
                    </Button>
                    <Button variant="outline" onClick={() => fileRef.current?.click()}>
                      <Upload aria-hidden="true" className="h-4 w-4" /> Upload photo
                    </Button>
                  </div>
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label="Upload selfie"
                onChange={(event) => {
                  void onPickSelfie(event.target.files?.[0] ?? null);
                  event.currentTarget.value = '';
                }}
              />
            </div>
            {selfieError || cameraError ? (
              <p role="alert" className="mt-2 text-xs font-medium text-rose-600">
                {selfieError || cameraError}
              </p>
            ) : null}
          </div>

          <div className="space-y-3">
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <p className="text-xs font-semibold text-slate-800">For a smooth check</p>
              <ul className="mt-3 space-y-2.5 text-xs text-slate-600">
                {[
                  'Use a well-lit room with light on your face',
                  'Remove glasses, hats and face coverings',
                  'Look straight at the camera and keep your face in frame',
                  'Avoid strong backlight or filters',
                ].map((tip) => (
                  <li key={tip} className="flex gap-2">
                    <Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    {tip}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4 text-[11px] leading-relaxed text-sky-900">
              Your selfie and full {meta.short} are sent only for this check and are never stored or logged.
              Only the result and last four digits are kept.
            </div>
          </div>
        </div>

        {submit.isError ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {submit.error instanceof Error ? submit.error.message : 'Verification could not be completed.'}
          </p>
        ) : null}

        <div className="mt-7 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button
            variant="outline"
            disabled={submit.isPending}
            onClick={() => {
              stopCamera();
              setStep('details');
            }}
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
          </Button>
          <Button
            loading={submit.isPending}
            onClick={() => {
              if (!selfie) {
                setSelfieError('Take or upload a selfie to continue.');
                return;
              }
              stopCamera();
              submit.mutate();
            }}
          >
            <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> Verify Identity
          </Button>
        </div>
      </Card>
    </div>
  );
}
