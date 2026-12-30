-- Additive: the model's expected swing and where its numbers came from.
ALTER TABLE "Signal" ADD COLUMN     "expectedSwing" DOUBLE PRECISION,
ADD COLUMN     "usualSwing" DOUBLE PRECISION,
ADD COLUMN     "swingLevel" TEXT,
ADD COLUMN     "asOf" TIMESTAMP(3),
ADD COLUMN     "modelVersion" TEXT;
